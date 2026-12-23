// Single-file Railway Function. Keep the watchdog in HappyView's region
// (us-east4) so connection times reflect the app's network path.
import { SQL } from "bun";

// Reviewed snapshot of https://firehose.directory/jetstreams.json (2026-12-22).
// Never let a remote directory change production routing without review.
export const hosts = [
  "jetstream1.us-east.bsky.network",
  "jetstream2.us-east.bsky.network",
  "jetstream1.us-west.bsky.network",
  "jetstream2.us-west.bsky.network",
  "sfo.firehose.stream",
  "chennai.firehose.stream",
  "frankfurt.firehose.stream",
  "jet.firehose.stream",
  "london.firehose.stream",
  "nyc.firehose.stream",
  "jetstream.waow.tech",
  "jetstream1.us-east.fire.hose.cam",
  "jetstream.fire.hose.cam",
  "jetstream2.fr.hose.cam",
];

const minute = 60_000;
type Probe = { host: string; latency: number };

function tier(host: string) {
  if (host.endsWith(".us-east.bsky.network")) return 0;
  if (host.endsWith(".us-west.bsky.network")) return 1;
  return 2;
}

// Require an actual play near the requested cursor. A stalled socket can
// still connect, emit identities, or echo the first old event.
export function matches(data: string, start: number, end: number): boolean {
  const event = JSON.parse(data);
  const commit = event.commit;
  return event.kind === "commit" && commit?.operation === "create" &&
    ["fm.teal.feed.play", "fm.teal.alpha.feed.play"].includes(commit.collection) &&
    typeof commit.record?.trackName === "string" &&
    Number.isSafeInteger(event.time_us) && event.time_us > start * 1000 && event.time_us <= end * 1000;
}

async function probe(host: string, start: number, end: number): Promise<Probe | null> {
  const began = performance.now();
  const url = new URL(`wss://${host}/subscribe`);
  url.searchParams.set("compress", "false");
  for (const collection of ["fm.teal.feed.play", "fm.teal.alpha.feed.play", "com.atproto.lexicon.schema"]) {
    url.searchParams.append("wantedCollections", collection);
  }
  url.searchParams.set("cursor", String(start * 1000));
  return new Promise((resolve) => {
    const socket = new WebSocket(url.href);
    let latency = Infinity;
    const timer = setTimeout(() => finish(null), 8000);
    function finish(result: Probe | null) {
      clearTimeout(timer);
      socket.onmessage = socket.onerror = socket.onclose = null;
      resolve(result);
      socket.close();
    }
    socket.onopen = () => { latency = Math.round(performance.now() - began); };
    socket.onerror = socket.onclose = () => finish(null);
    socket.onmessage = ({ data }) => {
      try {
        if (matches(data, start, end)) finish({ host, latency });
      } catch {
        finish(null);
      }
    };
  });
}

export async function healthy(candidates: string[], start: number, end: number) {
  const results = await Promise.all(candidates.map((host) => probe(host, start, end)));
  return results.filter((p): p is Probe => p !== null).sort(rank);
}

export function rank(a: Probe, b: Probe) {
  return tier(a.host) - tier(b.host) || a.latency - b.latency;
}

export function choose(current: string, live: Probe[], action: "recover" | "prefer") {
  if (action === "recover") {
    const official = live.filter((p) => tier(p.host) < 2);
    const pool = official.length ? official : live;
    return pool.find((p) => p.host !== current) ?? pool[0];
  }
  // Avoid bouncing between peers as their handshake times fluctuate.
  if (live.length && tier(live[0].host) < tier(current)) return live[0];
}

export function decision(age: number, stale: number, advancing: boolean, cooling: boolean, streak: number) {
  if (cooling) return;
  if (age >= stale) return advancing ? undefined : "recover";
  if (streak >= 3) return "prefer";
}

export function rewind(newest: number, now: number, saved: number) {
  // Account for clock skew, delayed submissions and cross-provider ordering.
  return Math.min(saved, (Math.min(newest, now) - 5 * minute) * 1000);
}

function need(name: string): string {
  const value = Bun.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function main() {
  const stale = Number(Bun.env.STALE_MINUTES ?? 15) * minute;
  const cooldown = Number(Bun.env.COOLDOWN_MINUTES ?? 30) * minute;
  if (!(stale > 0 && cooldown > 0)) throw new Error("invalid watchdog intervals");
  const projectId = need("RAILWAY_PROJECT_ID");
  const environmentId = need("RAILWAY_ENVIRONMENT_ID");
  const serviceId = need("HAPPYVIEW_SERVICE_ID");
  const token = need("RAILWAY_PROJECT_TOKEN");
  const sql = new SQL(need("DATABASE_URL"));

  async function railway<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const response = await fetch("https://backboard.railway.com/graphql/v2", {
      method: "POST", signal: AbortSignal.timeout(30000),
      headers: { "Content-Type": "application/json", "Project-Access-Token": token },
      body: JSON.stringify({ query, variables }),
    });
    const body = (await response.json()) as { data?: T; errors?: { message: string }[] };
    if (!response.ok || body.errors?.length || !body.data) {
      throw new Error(`Railway API: ${body.errors?.map((e) => e.message).join("; ") ?? response.status}`);
    }
    return body.data;
  }

  async function restartHappyView(): Promise<string> {
    const { deployments } = await railway<{
      deployments: { edges: { node: { id: string } }[] };
    }>(
      `query ($p: String!, $s: String!, $e: String!) {
        deployments(first: 1, input: { projectId: $p, serviceId: $s, environmentId: $e, status: { in: [SUCCESS] } }) {
          edges { node { id } }
        }
      }`,
      { p: projectId, s: serviceId, e: environmentId },
    );
    const id = deployments.edges[0]?.node.id;
    if (!id) throw new Error("no running HappyView deployment to restart");
    await railway(`mutation ($id: String!) { deploymentRestart(id: $id) }`, { id });
    return id;
  }

  async function remember(key: string, value: string) {
    await sql`
      INSERT INTO teal_watchdog (key, value, at) VALUES (${key}, ${value}, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, at = EXCLUDED.at
    `;
  }

  async function cursor(): Promise<number> {
    const [row] = await sql`SELECT value FROM happyview_instance_settings WHERE key='jetstream_cursor'`;
    const value = Number(row?.value);
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error("invalid Jetstream cursor");
    return value;
  }

  async function switchTo(host: string) {
    const input = { projectId, environmentId, serviceId, name: "JETSTREAM_URL", value: `wss://${host}` };
    const result = await railway<{ variableUpsert: boolean }>(
      "mutation ($input: VariableUpsertInput!) { variableUpsert(input: $input) }",
      { input },
    );
    if (!result.variableUpsert) throw new Error("Railway declined endpoint change");
  }

  async function activeHost() {
    const response = await fetch("https://view.teal.fm/config", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HappyView config: ${response.status}`);
    const { jetstream_url } = await response.json() as { jetstream_url: string };
    return new URL(jetstream_url).host;
  }

  async function recover(current: string, target: string, start: number, saved: number) {
    // The outgoing process flushes every five seconds, including during a
    // Railway rollout. Keep the rewind visible until the new consumer saves
    // its first replay position. Never hold a database lock across the deploy.
    const reset = async () => {
      await sql`UPDATE happyview_instance_settings SET value=${String(start)}
        WHERE key='jetstream_cursor' AND value::bigint >= ${saved} AND value::bigint > ${start}`;
    };
    await reset();
    let failed = false;
    const change = (target === current ? restartHappyView() : switchTo(target)).catch((error) => {
      failed = true;
      throw error;
    });
    const deadline = Date.now() + 90_000;
    const watch = async () => {
      while (!failed && Date.now() < deadline) {
        await Bun.sleep(500);
        const value = await cursor();
        if (failed) return false;
        if (value <= start) continue;
        if (value < saved || saved === start) return true;
        // A short replay can complete before the first cursor flush.
        if (target !== current && await activeHost().catch(() => null) === target) return true;
        await reset();
      }
      return false;
    };
    const [action, replay] = await Promise.allSettled([change, watch()]);
    if (action.status === "rejected") throw action.reason;
    await remember("restart", target);
    if (replay.status === "rejected") throw replay.reason;
    if (!replay.value) console.warn("watchdog: replay not observed, verify deployment and cursor");
  }

  try {
    await sql`CREATE TABLE IF NOT EXISTS teal_watchdog (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TIMESTAMPTZ NOT NULL)`;
    const state = Object.fromEntries(
      (await sql`SELECT key, value, at FROM teal_watchdog`).map((row: { key: string; value: string; at: Date }) => [
        row.key, row,
      ]),
    ) as Record<string, { value: string; at: Date } | undefined>;
    const [{ newest }] = await sql`
      SELECT to_char(to_timestamp(max(played_at)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS newest
      FROM teal_play_facts
      WHERE played_at <= floor(extract(epoch FROM now() + interval '10 minutes'))::bigint
    `;
    if (!newest) return;
    const now = Date.now();
    const previous = state.newest?.value;
    await remember("newest", newest);
    const current = await activeHost();
    if (!hosts.includes(current)) throw new Error("unrecognized Jetstream, skipping automatic changes");
    const live = await healthy(hosts, now - minute, now + 5000);
    console.log("watchdog:", JSON.stringify({ current, newest, live }));
    const preferred = live[0]?.host;
    const better = preferred && tier(preferred) < tier(current) ? String(tier(preferred)) : "";
    const streak = !better ? 0 : state.preferred?.value === better ? Number(state.streak?.value ?? 0) + 1 : 1;
    await remember("preferred", better);
    await remember("streak", String(streak));
    const cooling = !!state.restart && now - new Date(state.restart.at).getTime() < cooldown;
    const action = decision(now - Date.parse(newest), stale, !previous || newest > previous, cooling, streak);
    if (!action) return;

    const saved = await cursor();
    const start = rewind(Date.parse(newest), now, saved);
    if (now - start / 1000 >= 72 * 60 * minute) throw new Error("cursor outside HappyView replay window");
    const replay = await healthy(live.map((p) => p.host), Math.floor(start / 1000), start / 1000 + minute);
    const eligible = live.filter((p) => replay.some((r) => r.host === p.host));
    const target = choose(current, eligible, action);
    if (!target) {
      console.warn("watchdog: no suitable replay source, leaving cursor intact");
      return;
    }
    console.warn(`watchdog: ${current} -> ${target.host}, replay from ${start}`);
    await recover(current, target.host, start, saved);
  } finally {
    await sql.close();
  }
}

if (import.meta.main) await main();
