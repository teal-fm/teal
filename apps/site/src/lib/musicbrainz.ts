/**
 * MusicBrainz lookups for linking a play to its recording, release and
 * artists, for adding an album's tracks as listens, and for finding a release's group when it has no cover. The web service is CORS-open, so the browser calls it directly and
 * each person's searches count against their own IP's rate limit (one request
 * a second), which requests here are spaced to respect.
 */

import { duration } from "./format.ts";

const API = "https://musicbrainz.org/ws/2";

export type MbKind = "recording" | "release" | "artist";

export interface MbCredit {
  name: string;
  id: string;
}

/** A search result or lookup, flattened for display. */
export interface MbEntity {
  kind: MbKind;
  id: string;
  name: string;
  disambiguation?: string;
  /** Shown under the name, joined with " · ". */
  details: string[];
  /** Recordings and releases: who they're credited to. */
  artists?: MbCredit[];
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BARE = new RegExp(`^(?:mbid:)?(${UUID})$`, "i");
const LINK = new RegExp(
  `^(?:https?://)?(?:[a-z]+\\.)?musicbrainz\\.org/([a-z-]+)/(${UUID})(?:[/?#].*)?$`,
  "i",
);

/**
 * An MBID typed or pasted into a search box: bare, as `mbid:<uuid>`, or as a
 * musicbrainz.org link, which also says what kind of entity it is.
 */
export function parseMbid(
  text: string,
): { id: string; kind?: string } | undefined {
  const value = text.trim();
  const bare = BARE.exec(value);
  if (bare) return { id: bare[1].toLowerCase() };
  const link = LINK.exec(value);

  return link
    ? { id: link[2].toLowerCase(), kind: link[1].toLowerCase() }
    : undefined;
}

/** Thrown when MusicBrainz has nothing at that ID. */
export class MbNotFound extends Error {}

let nextSlot = 0;

/**
 * How many times to ask while MusicBrainz is busy. It turns requests away at
 * random once everyone's together pass its limit, sometimes three in four, and
 * says to come back in a second. This is about 20 seconds of asking.
 */
const TRIES = 16;
/** Covers are decoration, so they soon leave the queue to searches. */
const COVER_TRIES = 3;

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

async function get<T>(
  path: string,
  params: Record<string, string>,
  signal?: AbortSignal,
  tries = TRIES,
): Promise<T> {
  const query = new URLSearchParams({ ...params, fmt: "json" });
  for (let attempt = 1; ; attempt++) {
    // Requests start a little over a second apart.
    const now = Date.now();
    const wait = Math.max(0, nextSlot - now);
    nextSlot = Math.max(now, nextSlot) + 1100;
    if (wait > 0) await sleep(wait, signal);

    const response = await fetch(`${API}/${path}?${query}`, {
      signal,
      headers: { Accept: "application/json" },
    });
    if (response.ok) return (await response.json()) as T;
    if (response.status === 404 || response.status === 400)
      throw new MbNotFound();
    // 503 means slow down, or that MusicBrainz is busy for everyone. It asks
    // for a second's pause from its reply.
    if (response.status === 503 && attempt < tries) {
      nextSlot = Math.max(nextSlot, Date.now() + 1000);
      continue;
    }
    throw new Error(
      response.status === 503
        ? "MusicBrainz is busy. Try again in a moment."
        : `MusicBrainz couldn't answer (${response.status}).`,
    );
  }
}

// What the web service returns, as far as it's read here.
interface RawCredit {
  name: string;
  joinphrase?: string;
  artist: { id: string; name: string };
}
interface RawRelease {
  id: string;
  title: string;
  disambiguation?: string;
  date?: string;
  country?: string;
  status?: string;
  "artist-credit"?: RawCredit[];
  "release-group"?: { id?: string; "primary-type"?: string };
  media?: RawMedium[];
}
interface RawMedium {
  position?: number;
  title?: string;
  format?: string;
  "track-count"?: number;
  tracks?: RawTrack[];
}
interface RawTrack {
  id: string;
  number?: string;
  title: string;
  length?: number | null;
  "artist-credit"?: RawCredit[];
  recording: {
    id: string;
    title: string;
    length?: number | null;
    isrcs?: string[];
    "artist-credit"?: RawCredit[];
  };
}
interface RawReleaseGroup {
  id: string;
  title: string;
  disambiguation?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "first-release-date"?: string;
  "artist-credit"?: RawCredit[];
}
interface RawRecording {
  id: string;
  title: string;
  disambiguation?: string;
  length?: number | null;
  "first-release-date"?: string;
  "artist-credit"?: RawCredit[];
  releases?: RawRelease[];
}
interface RawArtist {
  id: string;
  name: string;
  disambiguation?: string;
  type?: string;
  country?: string;
  area?: { name?: string };
  "life-span"?: { begin?: string; end?: string };
}

const credited = (credits?: RawCredit[]) =>
  credits?.map((credit) => `${credit.name}${credit.joinphrase ?? ""}`).join("");

const creditsOf = (credits?: RawCredit[]): MbCredit[] | undefined =>
  credits?.map((credit) => ({ name: credit.name, id: credit.artist.id }));

const present = (values: (string | false | undefined | null)[]) =>
  values.filter((value): value is string => !!value);

function recordingOf(raw: RawRecording): MbEntity {
  const releases = raw.releases ?? [];
  const more = releases.length > 1 ? ` + ${releases.length - 1} more` : "";

  return {
    kind: "recording",
    id: raw.id,
    name: raw.title,
    disambiguation: raw.disambiguation || undefined,
    artists: creditsOf(raw["artist-credit"]),
    details: present([
      credited(raw["artist-credit"]),
      raw.length ? duration(raw.length / 1000) : undefined,
      releases[0] && `${releases[0].title}${more}`,
      raw["first-release-date"]?.slice(0, 4),
    ]),
  };
}

function formatsOf(media: RawRelease["media"] = []) {
  const formats = [
    ...new Set(media.map((medium) => medium.format).filter(Boolean)),
  ];
  const tracks = media.reduce(
    (sum, medium) => sum + (medium["track-count"] ?? 0),
    0,
  );

  return present([
    formats.join(" + "),
    tracks > 0 && `${tracks} track${tracks === 1 ? "" : "s"}`,
  ]);
}

function releaseOf(raw: RawRelease): MbEntity {
  return {
    kind: "release",
    id: raw.id,
    name: raw.title,
    disambiguation: raw.disambiguation || undefined,
    artists: creditsOf(raw["artist-credit"]),
    details: present([
      credited(raw["artist-credit"]),
      raw["release-group"]?.["primary-type"],
      raw.date,
      raw.country,
      ...formatsOf(raw.media),
      raw.status && raw.status !== "Official" && raw.status,
    ]),
  };
}

function artistOf(raw: RawArtist): MbEntity {
  const span = raw["life-span"];
  const years = span?.begin
    ? `${span.begin.slice(0, 4)}–${span.end?.slice(0, 4) ?? ""}`
    : undefined;

  return {
    kind: "artist",
    id: raw.id,
    name: raw.name,
    disambiguation: raw.disambiguation || undefined,
    details: present([raw.type, raw.area?.name ?? raw.country, years]),
  };
}

const LIMIT = "10";

/** A plain-text search, like the website's basic search box. */
export async function search(
  kind: MbKind,
  text: string,
  signal?: AbortSignal,
): Promise<MbEntity[]> {
  const params = { query: text, dismax: "true", limit: LIMIT };
  switch (kind) {
    case "recording": {
      const body = await get<{ recordings: RawRecording[] }>(
        "recording",
        params,
        signal,
      );
      return body.recordings.map(recordingOf);
    }
    case "release": {
      const body = await get<{ releases: RawRelease[] }>(
        "release",
        params,
        signal,
      );
      return body.releases.map(releaseOf);
    }
    case "artist": {
      const body = await get<{ artists: RawArtist[] }>(
        "artist",
        params,
        signal,
      );
      return body.artists.map(artistOf);
    }
  }
}

const INCLUDES: Record<MbKind, string> = {
  recording: "artist-credits releases",
  release: "artist-credits media release-groups",
  artist: "",
};

/** One entity by its MBID; throws MbNotFound when there's no such one. */
export async function lookup(
  kind: MbKind,
  id: string,
  signal?: AbortSignal,
): Promise<MbEntity> {
  const params: Record<string, string> = INCLUDES[kind]
    ? { inc: INCLUDES[kind] }
    : {};
  switch (kind) {
    case "recording":
      return recordingOf(
        await get<RawRecording>(`recording/${id}`, params, signal),
      );
    case "release":
      return releaseOf(await get<RawRelease>(`release/${id}`, params, signal));
    case "artist":
      return artistOf(await get<RawArtist>(`artist/${id}`, params, signal));
  }
}

/** The releases a recording appears on, or that belong to a release group. */
export async function releasesOf(
  by: "recording" | "release-group",
  id: string,
  signal?: AbortSignal,
): Promise<MbEntity[]> {
  const body = await get<{ releases: RawRelease[] }>(
    "release",
    { [by]: id, inc: "artist-credits media release-groups", limit: "100" },
    signal,
  );
  // Editions read best oldest first; the undated go last.
  if (by === "release-group") {
    body.releases.sort((a, b) =>
      (a.date || "9999").localeCompare(b.date || "9999"),
    );
  }

  return body.releases.map(releaseOf);
}

/** An album, across all its editions. */
export interface MbAlbum {
  id: string;
  name: string;
  details: string[];
}

/** A plain-text search for albums, singles and EPs. */
export async function searchAlbums(
  text: string,
  signal?: AbortSignal,
): Promise<MbAlbum[]> {
  const body = await get<{ "release-groups": RawReleaseGroup[] }>(
    "release-group",
    { query: text, dismax: "true", limit: LIMIT },
    signal,
  );

  return body["release-groups"].map((raw) => ({
    id: raw.id,
    name: raw.title,
    details: present([
      credited(raw["artist-credit"]),
      [raw["primary-type"], ...(raw["secondary-types"] ?? [])]
        .filter(Boolean)
        .join(" + "),
      raw["first-release-date"]?.slice(0, 4),
      raw.disambiguation,
    ]),
  }));
}

export interface MbTrack {
  /** The track's own ID, which no other track or edition shares. */
  id: string;
  recordingId: string;
  /** As printed, so a record's is "A1". */
  number: string;
  name: string;
  /** Milliseconds; undefined when nobody has entered it. */
  length?: number;
  artists: MbCredit[];
  /** The artists as credited, "Queen & David Bowie". */
  credit: string;
  isrc?: string;
}

export interface MbTracklist {
  id: string;
  name: string;
  credit: string;
  details: string[];
  /** The release group, for its other editions. */
  albumId?: string;
  discs: { name: string; tracks: MbTrack[] }[];
}

/** One edition with all its tracks, disc by disc. */
export async function tracklist(
  releaseId: string,
  signal?: AbortSignal,
): Promise<MbTracklist> {
  const raw = await get<RawRelease>(
    `release/${releaseId}`,
    { inc: "recordings artist-credits isrcs release-groups" },
    signal,
  );
  const discs = (raw.media ?? []).map((medium, i) => ({
    name: present([
      `Disc ${medium.position ?? i + 1}`,
      medium.title,
      medium.format,
    ]).join(" · "),
    tracks: (medium.tracks ?? []).map((track, n): MbTrack => {
      const { recording } = track;
      const credits =
        recording["artist-credit"] ??
        track["artist-credit"] ??
        raw["artist-credit"];
      return {
        id: track.id,
        recordingId: recording.id,
        number: track.number ?? String(n + 1),
        name: recording.title || track.title,
        length: track.length || recording.length || undefined,
        artists: creditsOf(credits) ?? [],
        credit: credited(credits) ?? "",
        isrc: recording.isrcs?.[0],
      };
    }),
  }));

  return {
    id: raw.id,
    name: raw.title,
    credit: credited(raw["artist-credit"]) ?? "",
    details: present([
      raw.disambiguation,
      raw.date,
      raw.country,
      ...formatsOf(raw.media),
    ]),
    albumId: raw["release-group"]?.id,
    discs: discs.filter((disc) => disc.tracks.length > 0),
  };
}

/** Recordings with this ISRC; usually one, which is a strong match for a play. */
export async function recordingsByIsrc(
  isrc: string,
  signal?: AbortSignal,
): Promise<MbEntity[]> {
  try {
    const body = await get<{ recordings: RawRecording[] }>(
      `isrc/${encodeURIComponent(isrc.trim().toUpperCase())}`,
      { inc: "artist-credits releases" },
      signal,
    );
    return body.recordings.map(recordingOf);
  } catch (error) {
    if (error instanceof MbNotFound) return [];
    throw error;
  }
}

// Release groups, for covers. A search takes up to 100 release IDs.
const GROUP_BATCH = 100;
/** How long to gather IDs, as a page's missing covers fail close together. */
const GROUP_DELAY = 150;
const groups = new Map<string, Promise<string | undefined>>();
const waiting = new Map<string, (group?: string) => void>();
let lookingUpGroups = false;

async function lookUpGroups() {
  if (lookingUpGroups) return;
  lookingUpGroups = true;
  while (waiting.size > 0) {
    // Covers go after any searches already in line, and never reserve a slot ahead.
    await sleep(GROUP_DELAY);
    while (nextSlot > Date.now()) await sleep(nextSlot - Date.now());

    const batch = [...waiting].slice(0, GROUP_BATCH);
    for (const [id] of batch) waiting.delete(id);
    try {
      const { releases } = await get<{ releases: RawRelease[] }>(
        "release",
        {
          query: `reid:(${batch.map(([id]) => id).join(" OR ")})`,
          limit: String(GROUP_BATCH),
        },
        undefined,
        COVER_TRIES,
      );
      const found = new Map(
        releases.map((raw) => [raw.id, raw["release-group"]?.id]),
      );
      for (const [id, resolve] of batch) resolve(found.get(id));
    } catch {
      // Forgotten, so the next cover to ask tries again.
      for (const [id, resolve] of batch) {
        groups.delete(id);
        resolve();
      }
    }
  }
  lookingUpGroups = false;
}

/**
 * The release group (the album across all its editions) of a bare release MBID;
 * undefined when MusicBrainz has none or can't say. Never rejects.
 */
export function releaseGroupOf(id: string): Promise<string | undefined> {
  let group = groups.get(id);
  if (!group) {
    group = new Promise((resolve) => waiting.set(id, resolve));
    groups.set(id, group);
    void lookUpGroups();
  }

  return group;
}

export const mbUrl = (kind: MbKind, id: string) =>
  `https://musicbrainz.org/${kind}/${id}`;
