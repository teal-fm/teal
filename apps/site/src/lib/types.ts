/** Shapes from the fm.teal.site.* queries in happyview/lexicons. */

export const PERIODS = ["day", "week", "month", "year", "all"] as const;
export type Period = (typeof PERIODS)[number];

export const PERIOD_LABELS: Record<Period, string> = {
  day: "Today",
  week: "This week",
  month: "This month",
  year: "This year",
  all: "All time",
};

export function periodOf(value: unknown, fallback: Period): Period {
  return PERIODS.includes(value as Period) ? (value as Period) : fallback;
}

export interface Play {
  uri: string;
  did: string;
  trackName: string;
  trackDiscriminant?: string;
  artists: string[];
  /** Each artist's MusicBrainz ID, in the same order; "" for an unlinked one. Absent when none are linked. */
  artistMbIds?: string[];
  releaseName?: string;
  releaseMbId?: string;
  /** Borrowed from another play of the same artist and album, for the cover; only when releaseMbId is absent. */
  coverMbId?: string;
  releaseDiscriminant?: string;
  recordingMbId?: string;
  isrc?: string;
  duration?: number;
  playedTime?: string;
  originUrl?: string;
  musicService?: string;
  client?: string;
}

export interface ArtistStat {
  name: string;
  plays: number;
  listeners?: number;
}

export interface TrackStat {
  trackName: string;
  artist?: string;
  releaseMbId?: string;
  plays: number;
  listeners?: number;
}

export interface ReleaseStat {
  releaseName: string;
  artist?: string;
  /** The artist is only an album credit, such as Various Artists, with no plays of its own. */
  creditOnly?: boolean;
  releaseMbId?: string;
  plays: number;
}

export interface Leaderboard {
  period: Period;
  plays: number;
  listenerCount: number;
  listeners: { did: string; plays: number }[];
  artists: ArtistStat[];
  tracks: TrackStat[];
  computedAt?: string;
  /** Older than its period's refresh interval; a rebuild follows in the background. */
  stale?: boolean;
}

/** pendingReleases: album artists are waiting to be looked up, which follows in the background. */
export interface ActorStats {
  did: string;
  period: Period;
  /** The range and music asked for, which an older HappyView script ignores and leaves out. */
  since?: string;
  until?: string;
  music?: Music;
  /** That music as the account's listens usually name it. Only on the first page. */
  about?: MusicNames;
  totalPlays: number;
  /** How long each all-time ranking is. Only on the first page, and not from an older HappyView script. */
  totalArtists?: number;
  totalTracks?: number;
  totalReleases?: number;
  plays: number;
  /** As the totals, for this period. */
  artistCount?: number;
  trackCount?: number;
  releaseCount?: number;
  artists: ArtistStat[];
  tracks: TrackStat[];
  releases: ReleaseStat[];
  pendingReleases?: boolean;
  /** When a kept answer was worked out, by its oldest number. Not from an older script. */
  computedAt?: string;
  /** Over 15 minutes old; HappyView works it out again in the background. */
  stale?: boolean;
}

/** Listens per hour, day, month or year of a range, in the viewer's time zone. */
export interface ActorHistory {
  since?: string;
  until?: string;
  music?: Music;
  unit: "hour" | "day" | "month" | "year";
  /** Calendar days in the range, up to today. */
  days: number;
  plays: number;
  /** Oldest first, empty ones included. `start` is 2026, 2026-05, 2026-05-01 or 2026-05-01T14. */
  buckets: { start: string; plays: number }[];
}

/** An artist someone is the all-time #1 listener of. */
export interface TopListenerArtist {
  name: string;
  /** Their listens of this artist. */
  plays: number;
  listeners: number;
  totalPlays: number;
}

export interface TopListenerArtists {
  did: string;
  /** How many artists in all, however many came back. */
  count: number;
  /** Most listeners first. */
  artists: TopListenerArtist[];
  computedAt?: string;
  /** Older than an hour; a rebuild follows in the background. */
  stale?: boolean;
}

/** An artist, or one of their tracks or albums, by name. */
export interface Music {
  artist: string;
  track?: string;
  release?: string;
}

export interface MusicNames {
  artist?: string;
  /** An album's artist that is only a credit, as on ReleaseStat. */
  creditOnly?: boolean;
  trackName?: string;
  releaseName?: string;
  releaseMbId?: string;
}

export interface MusicStats {
  period: Period;
  /** Names as they're usually written; absent when nobody has played this. */
  artist?: string;
  /** An album's artist that is only a credit, as on ReleaseStat. */
  creditOnly?: boolean;
  /** As on ActorStats, for albums. */
  pendingReleases?: boolean;
  trackName?: string;
  /** The album, or the one a track is usually played from. */
  releaseName?: string;
  releaseMbId?: string;
  totalPlays: number;
  plays: number;
  listenerCount: number;
  listeners: { did: string; plays: number }[];
  tracks: TrackStat[];
  releases: ReleaseStat[];
}

export interface PlaysPage {
  plays: Play[];
  cursor?: string;
  /** The range asked for, which an older HappyView script ignores and leaves out. */
  since?: string;
  until?: string;
  /** As since, but only for a library. */
  music?: Music;
}

/** Who someone is, as Bluesky (or failing that, their DID document) knows them. */
export interface Profile {
  did: string;
  handle?: string;
  displayName?: string;
  avatar?: string;
}

export type Profiles = Record<string, Profile>;
