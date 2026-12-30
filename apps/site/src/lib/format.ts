import type { Profile } from "./types";

const numbers = new Intl.NumberFormat("en");

export const count = (n: number) => numbers.format(n);

export function plural(n: number, one: string, many = `${one}s`) {
  return `${count(n)} ${n === 1 ? one : many}`;
}

/** Whether two names differ only in case or in typographic punctuation, as HappyView matches them. */
export function sameName(a: string, b: string) {
  const plain = (name: string) =>
    name
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/[\u2010\u2011]/g, "-")
      .replaceAll("…", "...")
      .toLowerCase();

  return plain(a) === plain(b);
}

/**
 * "1,204 listens to 88 artists, 120 albums and 431 tracks", or just the
 * listens when the rest isn't known. Lines never break inside a count.
 */
export function listenedTo(
  listens: number,
  artists?: number,
  albums?: number,
  tracks?: number,
) {
  const keep = (text: string) => text.replace(" ", "\u00a0");
  const listened = keep(plural(listens, "listen"));
  if (
    !listens ||
    artists === undefined ||
    albums === undefined ||
    tracks === undefined
  )
    return listened;

  return `${listened} to ${keep(plural(artists, "artist"))}, ${keep(plural(albums, "album"))} and ${keep(plural(tracks, "track"))}`;
}

/** Round numbers from 0 for a count axis, at most five of them. */
export function ticksFor(max: number) {
  const rough = Math.max(1, max / 4);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? 1;
  const ticks = [];
  for (let tick = 0; tick <= max; tick += step) ticks.push(tick);

  return ticks;
}

/** A MusicBrainz ID, which plays write bare or as `mbid:<uuid>`; undefined when it isn't one. */
export function mbid(value?: string) {
  const id = value?.replace(/^mbid:/, "");

  return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : undefined;
}

/** Cover Art Archive thumbnail for a release MBID, or for a release group's. */
export function coverUrl(
  value?: string,
  size: 250 | 500 = 250,
  kind: "release" | "release-group" = "release",
) {
  const id = mbid(value);

  return id && `https://coverartarchive.org/${kind}/${id}/front-${size}`;
}

const BSKY_AVATAR = "https://cdn.bsky.app/img/avatar/";

/** Bluesky's 128px copy of an avatar instead of its 1000px one, when that is sharp on a 3x screen. */
export function avatarUrl(url: string | undefined, size: number) {
  return size * 3 <= 128 && url?.startsWith(BSKY_AVATAR)
    ? url.replace("/img/avatar/", "/img/avatar_thumbnail/")
    : url;
}

/** A track length in seconds as "3:07" or "1:02:45". */
export function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);

  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export const libraryTitle = (profile: Profile | undefined) =>
  `${profile ? displayName(profile, profile.did) : "Listener"}'s library`;

export function profilePath(
  profile: Pick<Profile, "did" | "handle"> | undefined,
  did: string,
) {
  return profile?.handle ?? did;
}

export function displayName(profile: Profile | undefined, did: string) {
  return profile?.displayName?.trim() || profile?.handle || did;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
];
const relative = new Intl.RelativeTimeFormat("en", {
  numeric: "auto",
  style: "short",
});

export const FULL_DATE: Intl.DateTimeFormatOptions = {
  dateStyle: "long",
  timeStyle: "short",
};

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, FULL_DATE);
}

/** "Sunday, May 3, 2026", in the local time zone. */
export function formatDay(iso?: string) {
  return iso
    ? new Date(iso).toLocaleDateString("en", { dateStyle: "full" })
    : "Unknown day";
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString(undefined, { timeStyle: "short" });
}

export function timeAgo(iso?: string) {
  const time = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(time)) return "";
  const seconds = (Date.now() - time) / 1000;
  if (seconds < 60) return "just now";
  for (const [unit, size] of UNITS) {
    if (seconds >= size)
      return relative.format(-Math.floor(seconds / size), unit);
  }

  return "just now";
}
