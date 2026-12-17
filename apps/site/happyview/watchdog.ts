// HappyView's Jetstream consumer can hang without noticing: the socket stays
// open, no error is logged, and indexing just stops (it happened 2026-11-24).
// This runs as the `happyview-watchdog` Railway Function in the teal-happyview
// project, every 5 minutes, and restarts HappyView when indexing is stuck:
// the newest play is older than STALE_MINUTES and hasn't moved since the
// previous run. A stale index that is still advancing is catching up after a
// restart, and restarting it again would only start the replay over. Restarts
// are also at most once per COOLDOWN_MINUTES, so an upstream outage doesn't
// turn into a restart loop. HappyView resumes Jetstream from its saved cursor.
//
// Variables: DATABASE_URL (${{Postgres.DATABASE_URL}}), RAILWAY_PROJECT_TOKEN
// (a project token for production), HAPPYVIEW_SERVICE_ID. Railway provides
// RAILWAY_PROJECT_ID and RAILWAY_ENVIRONMENT_ID.
import { SQL } from "bun";

const STALE_MINUTES = Number(Bun.env.STALE_MINUTES ?? 15);
const COOLDOWN_MINUTES = Number(Bun.env.COOLDOWN_MINUTES ?? 30);

function need(name: string): string {
  const value = Bun.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const projectId = need("RAILWAY_PROJECT_ID");
const environmentId = need("RAILWAY_ENVIRONMENT_ID");
const serviceId = need("HAPPYVIEW_SERVICE_ID");
const token = need("RAILWAY_PROJECT_TOKEN");
const sql = new SQL(need("DATABASE_URL"));

async function railway<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await fetch("https://backboard.railway.com/graphql/v2", {
    method: "POST",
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

const minutesSince = (time: number) => (Date.now() - time) / 60_000;

try {
  await sql`CREATE TABLE IF NOT EXISTS teal_watchdog (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TIMESTAMPTZ NOT NULL)`;
  const state = Object.fromEntries(
    (await sql`SELECT key, value, at FROM teal_watchdog`).map((row: { key: string; value: string; at: Date }) => [
      row.key,
      row,
    ]),
  ) as Record<string, { value: string; at: Date } | undefined>;

  // The compact table stores Unix seconds. Keep the watchdog's UTC text format
  // so the previous observation still compares correctly across the migration.
  // Ignore clocks more than ten minutes ahead, as the site's feeds do.
  const [{ newest }] = await sql`
    SELECT to_char(to_timestamp(max(played_at)) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS newest
    FROM teal_play_facts
    WHERE played_at <= floor(extract(epoch FROM now() + interval '10 minutes'))::bigint
  `;
  if (!newest) {
    console.log("watchdog: no eligible plays, nothing to judge");
  } else {
    const age = minutesSince(Date.parse(newest));
    const previous = state.newest?.value;
    await remember("newest", newest);

    if (age < STALE_MINUTES) {
      console.log(`watchdog: ok, newest play ${newest} (${age.toFixed(1)} min old)`);
    } else if (!previous || newest > previous) {
      console.log(`watchdog: catching up, newest play ${newest} (${age.toFixed(1)} min old, was ${previous ?? "unknown"})`);
    } else {
      const restartedAt = state.restart?.at;
      const since = restartedAt ? minutesSince(new Date(restartedAt).getTime()) : Infinity;
      if (since < COOLDOWN_MINUTES) {
        console.warn(`watchdog: stuck at ${newest} but restarted ${since.toFixed(1)} min ago; waiting`);
      } else {
        const deployment = await restartHappyView();
        await remember("restart", deployment);
        console.warn(
          `watchdog: stuck, newest play ${newest} is ${age.toFixed(1)} min old and hasn't moved; restarted deployment ${deployment}`,
        );
      }
    }
  }
} finally {
  await sql.close();
}
