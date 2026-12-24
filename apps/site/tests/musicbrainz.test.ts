import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

type MusicBrainz = typeof import("../src/lib/musicbrainz.ts");

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const group = (release: string) => release.replace("-4000-", "-4001-");

let requests: { at: number; url: URL }[];
let respond: (url: URL) => Response;

/** Every release asked for, each in a group of its own. */
function allFound(url: URL) {
  const ids = url.searchParams.get("query")?.match(/[0-9a-f-]{36}/g) ?? [];

  return Response.json({
    releases: ids.map((release) => ({
      id: release,
      title: "",
      "release-group": { id: group(release) },
    })),
  });
}

/** Moves the mocked clock on, letting promises settle at each step. */
async function pass(ms: number) {
  for (let i = 0; i < ms; i += 50) {
    mock.timers.tick(50);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

let modules = 0;
/** A fresh copy of the module, as its queue and cache live as long as a page. */
const load = (): Promise<MusicBrainz> =>
  import(`../src/lib/musicbrainz.ts?copy=${modules++}`);

beforeEach(() => {
  mock.timers.reset();
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  requests = [];
  respond = allFound;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    requests.push({ at: Date.now(), url });
    return respond(url);
  };
});

test("looks up a page's releases in one request, and each only once", async () => {
  const { releaseGroupOf } = await load();
  const found = Promise.all([1, 2, 1].map((n) => releaseGroupOf(id(n))));
  await pass(500);

  assert.deepEqual(await found, [group(id(1)), group(id(2)), group(id(1))]);
  assert.equal(await releaseGroupOf(id(2)), group(id(2)));
  assert.equal(requests.length, 1);
});

test("splits more than 100 releases, spacing the requests", async () => {
  const { releaseGroupOf } = await load();
  const ids = Array.from({ length: 101 }, (_, n) => id(n));
  const found = Promise.all(ids.map(releaseGroupOf));
  await pass(3000);

  assert.deepEqual(await found, ids.map(group));
  assert.equal(requests.length, 2);
  assert.ok(requests[1].at - requests[0].at >= 1100);
});

test("goes after searches that are already waiting", async () => {
  const { releaseGroupOf, search } = await load();
  respond = (url) =>
    url.searchParams.get("query")?.startsWith("reid:")
      ? allFound(url)
      : Response.json({ artists: [] });
  const cover = releaseGroupOf(id(1));
  const searches = ["a", "b", "c"].map((text) => search("artist", text));
  await pass(5000);
  await Promise.all([cover, ...searches]);

  assert.deepEqual(
    requests.map(({ url }) => url.searchParams.get("query")),
    ["a", "b", "c", `reid:(${id(1)})`],
  );
});

test("answers undefined when MusicBrainz fails, then tries again", async () => {
  const { releaseGroupOf } = await load();
  respond = () => {
    throw new TypeError("Failed to fetch");
  };
  const failed = releaseGroupOf(id(1));
  await pass(500);
  assert.equal(await failed, undefined);

  respond = allFound;
  const found = releaseGroupOf(id(1));
  await pass(2000);
  assert.equal(await found, group(id(1)));
});

test("answers undefined for a release MusicBrainz doesn't have", async () => {
  const { releaseGroupOf } = await load();
  respond = () => Response.json({ releases: [] });
  const found = releaseGroupOf(id(1));
  await pass(500);

  assert.equal(await found, undefined);
});

const busy = () => new Response("{}", { status: 503 });

test("waits a second from a slow busy reply before asking again", async () => {
  const { search } = await load();
  const answered: number[] = [];
  globalThis.fetch = async () => {
    requests.push({ at: Date.now(), url: new URL("https://musicbrainz.org") });
    await new Promise((resolve) => setTimeout(resolve, 800));
    answered.push(Date.now());
    return requests.length < 3 ? busy() : Response.json({ artists: [] });
  };
  const found = search("artist", "a");
  await pass(8000);
  await found;

  assert.equal(requests.length, 3);
  for (let i = 1; i < requests.length; i++)
    assert.ok(requests[i].at - answered[i - 1] >= 1000);
});

test("keeps asking, a second apart, while MusicBrainz is busy", async () => {
  const { search } = await load();
  respond = () =>
    requests.length < 10 ? busy() : Response.json({ artists: [] });
  const found = search("artist", "a");
  await pass(11_000);

  assert.deepEqual(await found, []);
  assert.equal(requests.length, 10);
  for (let i = 1; i < requests.length; i++)
    assert.ok(requests[i].at - requests[i - 1].at >= 1100);
});

test("gives up in the end, and stops as soon as the search is dropped", async () => {
  const { search } = await load();
  respond = busy;
  const failed = assert.rejects(search("artist", "a"), /busy/);
  await pass(20_000);
  await failed;
  assert.equal(requests.length, 16);

  const controller = new AbortController();
  const dropped = assert.rejects(search("artist", "b", controller.signal));
  await pass(3000);
  controller.abort();
  const sent = requests.length;
  await pass(5000);
  await dropped;
  assert.equal(requests.length, sent);
});

test("a busy MusicBrainz doesn't keep covers in the queue for long", async () => {
  const { releaseGroupOf } = await load();
  respond = busy;
  const found = releaseGroupOf(id(1));
  await pass(5000);

  assert.equal(await found, undefined);
  assert.equal(requests.length, 3);
});
