import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { playOf, tidTime } from "./records";
import { cached } from "./server/cache";
import { happyview, happyviewInBackground } from "./server/happyview";
import { getProfiles, resolveActor } from "./server/identity";
import { getRecord } from "./server/records";
import { getNowPlaying } from "./server/status";
import type {
  ActorHistory,
  ActorStats,
  Leaderboard,
  Music,
  MusicStats,
  Period,
  PlaysPage,
  Profile,
  Profiles,
  TopListenerArtists,
} from "./types";

/** Lua can't tell an empty array from an empty object, so empty lists may arrive as {}. */
const list = <T>(value: T[] | undefined): T[] =>
  Array.isArray(value) ? value : [];

/** A page of plays with the people who played them. */
export interface PlaysWithProfiles extends PlaysPage {
  profiles: Profiles;
}

/** Whose plays, and of what; everyone's plays of everything when empty. */
export interface PlaysFilter extends Partial<Music> {
  did?: string;
  /** Played at this UTC time or later, as YYYY-MM-DDTHH:MM:SSZ. */
  since?: string;
  /** Played before this UTC time. */
  until?: string;
  /** Lists what `did`'s library counts as an album, rather than what everyone's page does. */
  library?: boolean;
  /** Skips the cache, for right after the visitor edited a listen. */
  fresh?: boolean;
}

interface Asked {
  since?: string;
  until?: string;
  music?: Music;
}

/**
 * HappyView scripts older than this site ignore the parameters they don't know.
 * Without this, all-time numbers would pass for a range's, or a whole library's
 * for one artist's.
 */
function checkAnswer<T extends Asked>(answer: T, asked: Asked) {
  const { music } = asked;
  if (
    answer.since !== asked.since ||
    answer.until !== asked.until ||
    answer.music?.artist !== music?.artist ||
    answer.music?.track !== music?.track ||
    answer.music?.release !== music?.release
  )
    throw new Error("HappyView answered for a different range or music");

  return answer;
}

async function playsPage(
  { did, artist, track, release, since, until, library, fresh }: PlaysFilter,
  cursor: string | undefined,
  limit: number,
) {
  const page = await happyview<PlaysPage>(
    "fm.teal.site.getPlays",
    {
      did,
      artist,
      track,
      release,
      since,
      until,
      library: library ? "true" : undefined,
      cursor,
      limit,
    },
    cursor || fresh ? 0 : 15,
  );
  checkAnswer(page, {
    since,
    until,
    music: library && artist ? { artist, track, release } : undefined,
  });
  const plays = list(page.plays).map((play) => ({
    ...play,
    artists: list(play.artists),
  }));
  const profiles = await getProfiles(
    did ? [did] : plays.map((play) => play.did),
  );

  return { plays, cursor: page.cursor, profiles } satisfies PlaysWithProfiles;
}

/**
 * The home page is also the landing page, so it renders without the
 * leaderboard when HappyView is down rather than failing outright.
 */
export const getHome = createServerFn({ method: "GET" })
  .validator((data: { period: Period }) => data)
  .handler(async ({ data }) => {
    try {
      const [board, recent] = await Promise.all([
        happyview<Leaderboard>(
          "fm.teal.site.getLeaderboard",
          { period: data.period, limit: 10 },
          60,
        ),
        playsPage({}, undefined, 8),
      ]);
      // A stale board still renders; HappyView rebuilds it after this response.
      if (board.stale) {
        happyviewInBackground("fm.teal.site.getLeaderboard", {
          period: data.period,
          limit: 10,
          refresh: "true",
        });
      }
      const leaderboard: Leaderboard = {
        ...board,
        listeners: list(board.listeners),
        artists: list(board.artists),
        tracks: list(board.tracks),
      };
      const listeners = await getProfiles(
        leaderboard.listeners.map((listener) => listener.did),
      );

      return {
        leaderboard,
        recent,
        profiles: { ...recent.profiles, ...listeners },
      };
    } catch (error) {
      console.error("home: leaderboard unavailable", error);

      return undefined;
    }
  });

export const getPlays = createServerFn({ method: "GET" })
  .validator((data: PlaysFilter & { cursor?: string }) => data)
  .handler(({ data }) => playsPage(data, data.cursor, 30));

/**
 * Where the browser signs in: HappyView's public URL and the key of its public
 * API client. Undefined when sign-in isn't set up, which hides it.
 */
export const getAuthConfig = createServerFn({ method: "GET" }).handler(() => {
  const instanceUrl =
    process.env.HAPPYVIEW_PUBLIC_URL ?? process.env.HAPPYVIEW_URL;
  const clientKey = process.env.HAPPYVIEW_LOGIN_CLIENT_KEY;

  return instanceUrl && clientKey ? { instanceUrl, clientKey } : undefined;
});

/** The browser fetches its own public repository directly from the PDS. */
export const getExportPds = createServerFn({ method: "GET" })
  .validator((did: string) => {
    if (typeof did !== "string" || !did.startsWith("did:"))
      throw new Error("did is required");

    return did;
  })
  .handler(async ({ data }) => {
    const doc = await resolveActor(data);
    if (!doc?.pds || doc.did !== data) throw new Error("Unknown repository");

    return doc.pds;
  });

/** Names and avatars for accounts first seen in the live feed. */
export const getProfilesFor = createServerFn({ method: "GET" })
  .validator((data: { dids: string[] }) => ({
    dids: (Array.isArray(data?.dids) ? data.dids : [])
      .filter((did) => typeof did === "string" && did.startsWith("did:"))
      .slice(0, 25),
  }))
  .handler(({ data }) => getProfiles(data.dids));

/**
 * The artists someone is the #1 listener of. The badges are a garnish, so
 * when HappyView can't say, the profile shows none rather than failing.
 */
async function topListenerArtists(
  did: string,
  limit: number,
): Promise<TopListenerArtists | undefined> {
  try {
    const result = await happyview<TopListenerArtists>(
      "fm.teal.site.getTopListenerArtists",
      { did, limit },
      60,
    );
    // A stale table still answers; HappyView rebuilds it after this response.
    if (result.stale) {
      happyviewInBackground("fm.teal.site.getTopListenerArtists", {
        did,
        limit: 1,
        refresh: "true",
      });
    }

    return { ...result, artists: list(result.artists) };
  } catch (error) {
    console.error("top listener artists unavailable", error);

    return undefined;
  }
}

/** Every artist someone is the #1 listener of, for "View all". */
export const getTopListenerArtists = createServerFn({ method: "GET" })
  .validator((data: { did: string }) => {
    if (typeof data?.did !== "string" || !data.did.startsWith("did:"))
      throw new Error("did is required");

    return { did: data.did };
  })
  .handler(({ data }) => topListenerArtists(data.did, 1000));

/**
 * Looks up album artists met for the first time, after this response, so
 * albums split between artists join up on a later one.
 */
const resolveReleases = () =>
  happyviewInBackground("fm.teal.site.resolveReleases", {});

/** Someone's top music. */
async function actorStats(
  params: {
    did: string;
    period: Period;
    since?: string;
    until?: string;
    artist?: string;
    track?: string;
    release?: string;
    only?: Ranking;
    limit?: number;
    offset?: number;
  },
  ttl = 60,
): Promise<ActorStats> {
  const raw = await happyview<ActorStats>(
    "fm.teal.site.getActorStats",
    params,
    ttl,
  );
  if (raw.pendingReleases) resolveReleases();
  // A stale answer still renders; HappyView works it out again after this response.
  if (raw.stale) {
    happyviewInBackground("fm.teal.site.getActorStats", {
      did: params.did,
      period: params.period,
      refresh: "true",
    });
  }

  return {
    ...raw,
    artists: list(raw.artists),
    tracks: list(raw.tracks),
    releases: list(raw.releases),
  };
}

export const getProfilePage = createServerFn({ method: "GET" })
  .validator((data: { actor: string; period: Period }) => data)
  .handler(async ({ data }) => {
    const doc = await resolveActor(data.actor);
    if (!doc) throw notFound();

    const [profiles, stats, plays, nowPlaying, topListener] = await Promise.all(
      [
        getProfiles([doc.did]),
        actorStats({ did: doc.did, period: data.period }),
        playsPage({ did: doc.did }, undefined, 30),
        getNowPlaying(doc.did),
        topListenerArtists(doc.did, 3),
      ],
    );
    const profile: Profile = {
      ...profiles[doc.did],
      did: doc.did,
      handle: doc.handle,
    };

    return {
      profile,
      stats,
      plays,
      nowPlaying: nowPlaying ?? null,
      topListener: topListener ?? null,
    };
  });

/** Whose library, and between which UTC times; all of it when both are left out. */
export interface LibraryRange {
  did: string;
  since?: string;
  until?: string;
}

export type Ranking = "artists" | "tracks" | "releases";

/** How many entries of each ranking a library page loads at a time. */
export const LIBRARY_PAGE = 50;

function validLibraryRange<T extends LibraryRange>(data: T) {
  if (typeof data?.did !== "string" || !data.did.startsWith("did:"))
    throw new Error("did is required");

  return data;
}

export const getLibraryProfile = createServerFn({ method: "GET" })
  .validator((data: { actor: string }) => data)
  .handler(async ({ data }) => {
    const doc = await resolveActor(data.actor);
    if (!doc) throw notFound();
    const profiles = await getProfiles([doc.did]);

    return {
      ...profiles[doc.did],
      did: doc.did,
      handle: doc.handle,
    } satisfies Profile;
  });

export interface LibraryQuery extends LibraryRange {
  /** Only this artist, album or track of it. */
  music?: Music;
  /** Skips the cache, for right after the visitor edited a listen. */
  fresh?: boolean;
}

async function libraryStats(
  { did, since, until, music, fresh }: LibraryQuery,
  page: { only?: Ranking; offset?: number } = {},
) {
  const stats = await actorStats(
    {
      did,
      period: "all",
      since,
      until,
      ...music,
      ...page,
      limit: LIBRARY_PAGE,
    },
    fresh ? 0 : 60,
  );

  return checkAnswer(stats, { since, until, music });
}

/** How many artists, albums and tracks a range has, and the top of each ranking. */
export const getLibraryStats = createServerFn({ method: "GET" })
  .validator((data: LibraryQuery) => validLibraryRange(data))
  .handler(({ data }) => libraryStats(data));

/** The next page of one of those rankings. */
export const getMoreLibraryStats = createServerFn({ method: "GET" })
  .validator((data: LibraryQuery & { only: Ranking; offset: number }) => {
    if (
      !Number.isInteger(data?.offset) ||
      data.offset < 0 ||
      data.offset > 1_000_000
    )
      throw new Error("offset is invalid");

    return validLibraryRange(data);
  })
  .handler(({ data: { only, offset, ...query } }) =>
    libraryStats(query, { only, offset }),
  );

/** A range's listens over time, for its chart. */
export const getActorHistory = createServerFn({ method: "GET" })
  .validator((data: LibraryQuery & { timeZone: string }) =>
    validLibraryRange(data),
  )
  .handler(async ({ data: { did, since, until, music, timeZone, fresh } }) => {
    const history = await happyview<ActorHistory>(
      "fm.teal.site.getActorHistory",
      { did, since, until, ...music, timeZone },
      fresh ? 0 : 60,
    );
    checkAnswer(history, { since, until, music });

    return { ...history, buckets: list(history.buckets) };
  });

interface MoreActorStatsQuery {
  did: string;
  period: Period;
  /** The one ranking to work out; tabs opened before this existed leave it out. */
  only?: Ranking;
  offset: number;
}

export const getMoreActorStats = createServerFn({ method: "GET" })
  .validator((data: MoreActorStatsQuery) => {
    if (typeof data?.did !== "string" || !data.did.startsWith("did:"))
      throw new Error("did is required");
    if (
      !Number.isInteger(data.offset) ||
      data.offset < 0 ||
      data.offset > 1_000_000
    )
      throw new Error("offset is invalid");

    return data;
  })
  .handler(({ data: { did, period, only, offset } }) =>
    actorStats({ did, period, only, limit: 10, offset }),
  );

/** An artist, track or album page: its leaderboards and latest listens. */
export const getMusicPage = createServerFn({ method: "GET" })
  .validator((data: { music: Music; period: Period }) => data)
  .handler(async ({ data: { music, period } }) => {
    const asked = happyview<MusicStats>(
      "fm.teal.site.getMusicStats",
      { ...music, period },
      60,
    );
    const [raw, plays, profiles] = await Promise.all([
      asked,
      playsPage(music, undefined, 30),
      asked.then(({ listeners }) =>
        getProfiles(list(listeners).map(({ did }) => did)),
      ),
    ]);
    if (!raw.totalPlays) throw notFound();
    if (raw.pendingReleases) resolveReleases();

    const stats: MusicStats = {
      ...raw,
      listeners: list(raw.listeners),
      tracks: list(raw.tracks),
      releases: list(raw.releases),
    };

    return { music, stats, plays, profiles };
  });

export type MusicPageData = Awaited<ReturnType<typeof getMusicPage>>;

export const getMoreMusicStats = createServerFn({ method: "GET" })
  .validator((data: { music: Music; period: Period; offset: number }) => {
    if (
      !Number.isInteger(data.offset) ||
      data.offset < 0 ||
      data.offset > 1_000_000
    )
      throw new Error("offset is invalid");

    return data;
  })
  .handler(async ({ data: { music, period, offset } }) => {
    const raw = await happyview<MusicStats>(
      "fm.teal.site.getMusicStats",
      { ...music, period, offset },
      60,
    );
    if (!raw.totalPlays) throw notFound();

    const stats: MusicStats = {
      ...raw,
      listeners: list(raw.listeners),
      tracks: list(raw.tracks),
      releases: list(raw.releases),
    };
    const profiles = await getProfiles(stats.listeners.map(({ did }) => did));

    return { stats, profiles };
  });

/** Both play collections; an account that moved off alpha often has the same rkey in each. */
const PLAY_COLLECTIONS = ["fm.teal.feed.play", "fm.teal.alpha.feed.play"];

/** Record keys, per the atproto spec. */
const RKEY = /^[A-Za-z0-9._:~-]{1,512}$/;

/**
 * One listen, read from the listener's repo rather than HappyView, so a link
 * works the moment the play is written. The stable record wins over its alpha
 * twin.
 */
export const getListen = createServerFn({ method: "GET" })
  .validator((data: { actor: string; rkey: string }) => data)
  .handler(async ({ data }) => {
    if (!RKEY.test(data.rkey) || data.rkey === "." || data.rkey === "..")
      throw notFound();
    const actor = data.actor.trim().toLowerCase();
    const resolving = resolveActor(actor);
    const did = actor.startsWith("did:") ? actor : (await resolving)?.did;
    if (!did) throw notFound();

    // A DID needs no resolving first, so everything runs at once. Slingshot
    // answers unknown DIDs' records, and some PDSes' missing ones, with a 500,
    // so no failure counts until the account is known to exist, and one
    // collection failing mustn't hide the play from the other.
    const [identity, profiles, ...results] = await Promise.allSettled([
      resolving,
      getProfiles([did]),
      ...PLAY_COLLECTIONS.map((collection) =>
        cached(`rec:${did}/${collection}/${data.rkey}`, 15, () =>
          getRecord(did, collection, data.rkey),
        ),
      ),
    ]);
    if (identity.status === "rejected") throw identity.reason;
    const doc = identity.value;
    if (!doc) throw notFound();

    const records = results.map((result) =>
      result.status === "fulfilled" ? result.value : undefined,
    );
    const index = records.findIndex((record) => record !== undefined);
    const record = records[index];
    if (!record) {
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason;
      throw notFound();
    }
    if (profiles.status === "rejected") throw profiles.reason;

    const uri = `at://${did}/${PLAY_COLLECTIONS[index]}/${data.rkey}`;
    const play = playOf(uri, did, record, tidTime(data.rkey));
    const profile: Profile = {
      ...profiles.value[did],
      did,
      handle: doc.handle,
    };

    return { play, profile };
  });
