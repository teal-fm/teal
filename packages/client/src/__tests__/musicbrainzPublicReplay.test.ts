import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MusicBrainzRecording, SearchParams } from "../oldStamp";

interface Fixture {
  searchLimit: number;
  cases: Array<{
    name: string;
    input: SearchParams;
    label: number;
    maxRank?: number;
    requests?: number;
  }>;
  labels: Array<{ recordingId: string }>;
  responses: Array<{ query: string; recordings: MusicBrainzRecording[] }>;
  recordingLookup: { url: string; response: object };
}

// SAFETY: The checked-in fixture uses the versioned case, label and response format above.
const fixture = JSON.parse(readFileSync(
  join(__dirname, "fixtures/musicbrainz-public.json"), "utf8",
)) as Fixture;

const responses = new Map(
  fixture.responses.map(({ query, recordings }) => [query, recordings]),
);

let searchMusicbrainz: typeof import("../searchOrchestrator").searchMusicbrainz;

beforeEach(() => {
  const previousRate = process.env.MB_RATE_LIMIT_MS;
  process.env.MB_RATE_LIMIT_MS = "0";

  try {
    jest.isolateModules(() => {
      ({ searchMusicbrainz } = jest.requireActual<typeof import("../searchOrchestrator")>("../searchOrchestrator"));
    });
  } finally {
    if (previousRate === undefined) delete process.env.MB_RATE_LIMIT_MS;
    else process.env.MB_RATE_LIMIT_MS = previousRate;
  }
});

afterEach(() => jest.restoreAllMocks());

describe("MusicBrainz public recording search replay", () => {
  // The expected recording IDs come from independent MusicBrainz album tracklists.
  it.each(fixture.cases)(
    "$name finds the recording within the expected rank and request count",
    async ({ input, label, maxRank = 1, requests = 1 }) => {
      const missing: string[] = [];

      const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = new URL(String(input));

        if (url.href === fixture.recordingLookup.url) return Response.json(fixture.recordingLookup.response);

        const query = url.searchParams.get("query");
        const recordings = query === null ? undefined : responses.get(query);

        if (
          url.origin !== "https://musicbrainz.org" ||
          url.pathname !== "/ws/2/recording" ||
          url.searchParams.get("limit") !== String(fixture.searchLimit) ||
          recordings === undefined
        ) {
          missing.push(url.href);

          return new Response(null, { status: 400 });
        }

        return Response.json({ recordings });
      });

      const results = await searchMusicbrainz(input);
      expect(missing).toEqual([]);
      expect(results.slice(0, maxRank).map(({ id }) => id)).toContain(fixture.labels[label].recordingId);
      expect(fetch).toHaveBeenCalledTimes(requests);
    },
  );
});

it("keeps the original result when the translated title finds only a different album or song", async () => {
  const original = { id: "live", title: "花火", score: 100, "artist-credit": [{ name: "Ado" }] };

  const fetch = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ recordings: [] }))
    .mockResolvedValueOnce(Response.json({ recordings: [original] }))
    .mockResolvedValueOnce(Response.json({ recordings: [
      { ...original, id: "other-album", releases: [{ title: "Other" }] },
      { ...original, id: "other-song", title: "花火 remix", releases: [{ title: "狂言" }] },
    ] }));

  const results = await searchMusicbrainz({ track: "Fireworks", artist: "Ado", release: "狂言" });
  expect(results.map(({ id }) => id)).toEqual(["live"]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("retries a busy work lookup and caches the recovered title", async () => {
  const input = { track: "Zenzenzense - movie ver.", artist: "RADWIMPS", release: "Your Name" };
  let lookups = 0;

  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));

    if (url.href === fixture.recordingLookup.url) {
      lookups++;

      return lookups === 1 ? new Response(null, { status: 503 }) : Response.json(fixture.recordingLookup.response);
    }

    return Response.json({ recordings: responses.get(url.searchParams.get("query") ?? "") ?? [] });
  });

  const results = await searchMusicbrainz(input);
  expect(results[0]?.title).toBe("前前前世 (movie ver.)");
  expect(await searchMusicbrainz(input)).toEqual(results);
  expect(fetch).toHaveBeenCalledTimes(5);
});

it("does not guess an original title when more than one work was performed", async () => {
  const performance = { type: "performance", work: { relations: [{
    type: "other version", direction: "backward", attributes: ["translated"], work: { title: "Original" },
  }] } };

  const fetch = jest.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ recordings: [] }))
    .mockResolvedValueOnce(Response.json({ recordings: [{
      id: "medley", title: "Track (English ver.)", score: 100, "artist-credit": [{ name: "Artist" }],
    }] }))
    .mockResolvedValueOnce(Response.json({ relations: [performance, performance] }));

  const results = await searchMusicbrainz({ track: "Track - movie ver.", artist: "Artist", release: "Album" });
  expect(results.map(({ id }) => id)).toEqual(["medley"]);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("counts all seven cold requests on a miss with cleaning and a CJK artist alias", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (input) =>
    new URL(String(input)).pathname === "/ws/2/artist"
      ? Response.json({ artists: [{ name: "Example Artist" }] })
      : Response.json({ recordings: [] }),
  );

  const input = { track: "No Such Song (Remastered)", artist: "架空楽団", release: "Example Release" };

  expect(await searchMusicbrainz(input)).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(7);
  expect(await searchMusicbrainz(input)).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(7);
});

it("tries a CJK artist alias when three exact hits are weak", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input));

    if (url.pathname === "/ws/2/artist") {
      return Response.json({ artists: [{ name: "Example Artist" }] });
    }

    if (url.searchParams.get("query")?.includes('artist:"Example Artist"')) {
      return Response.json({ recordings: [{ id: "desired", title: "Example Song", score: 100 }] });
    }

    return Response.json({
      recordings: Array.from({ length: 3 }, (_, index) => ({
        id: `weak-${index}`, title: `Other Song ${index}`, score: 50,
      })),
    });
  });

  const results = await searchMusicbrainz({ track: "Example Song", artist: "架空歌手" });
  expect(results[0]?.id).toBe("desired");
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([
    "/ws/2/recording", "/ws/2/artist", "/ws/2/recording",
  ]);
});

it("stops a cancelled request before any follow-up lookup", async () => {
  const controller = new AbortController();

  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async (_input, options) => {
    expect(options?.signal).toBe(controller.signal);
    controller.abort();
    throw new Error("Search was cancelled");
  });

  await expect(searchMusicbrainz(
    { track: "Example Song", artist: "架空歌手" },
    { throwOnError: true, signal: controller.signal },
  )).rejects.toThrow("cancelled");
  expect(fetch).toHaveBeenCalledTimes(1);
});
