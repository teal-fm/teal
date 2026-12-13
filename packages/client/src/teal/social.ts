import type { MusicTarget } from "./api";
import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";

/** Only the author's exact post record may be removed from their repository. */
export function socialPostDeleteParams(
  uri: string,
  viewerDid: string,
  cid: string,
) {
  const match =
    /^at:\/\/([^/]+)\/fm\.teal\.feed\.social\.post\/([A-Za-z0-9._~:-]+)$/.exec(
      uri,
    );

  if (
    !match ||
    match[1] !== viewerDid ||
    !viewerDid.startsWith("did:") ||
    !cid ||
    match[2] === "." ||
    match[2] === ".."
  ) {
    throw new Error("Only your own Teal post can be deleted.");
  }

  return {
    repo: viewerDid,
    collection: "fm.teal.feed.social.post",
    rkey: match[2],
    swapRecord: cid,
  };
}

type TrackArtist = {
  artistName?: string;
  name?: string;
  artistMbId?: string;
  mbid?: string;
};

export type TrackViewLike = {
  trackName?: string;
  trackMbId?: string;
  recordingMbId?: string;
  duration?: number;
  artistNames?: string[];
  artistMbIds?: string[];
  artists?: TrackArtist[];
  releaseName?: string;
  releaseMbId?: string;
  isrc?: string;
  originUri?: string;
};

export function trackViewToPlayView(track?: TrackViewLike): PlayView {
  const value = track ?? {};

  const artists =
    value.artists?.map((artist, index) => ({
      artistName:
        artist.artistName ||
        artist.name ||
        value.artistNames?.[index] ||
        "Unknown artist",
      artistMbId:
        artist.artistMbId || artist.mbid || value.artistMbIds?.[index],
    })) ||
    value.artistNames?.map((artistName, index) => ({
      artistName,
      artistMbId: value.artistMbIds?.[index],
    })) ||
    [];

  // SAFETY: TrackView MBIDs and origin URIs come from records validated against
  // the fm.teal lexicons, whose fields are already URI strings.
  return {
    trackName: value.trackName || "Unknown track",
    trackMbId: value.trackMbId,
    recordingMbId: value.recordingMbId || value.trackMbId,
    duration: value.duration,
    artists,
    releaseName: value.releaseName,
    releaseMbId: value.releaseMbId,
    isrc: value.isrc,
    originUri: value.originUri,
  } as PlayView;
}

export function playViewToTrackView(play: PlayView): TrackViewLike {
  return {
    trackName: play.trackName,
    trackMbId: play.trackMbId,
    recordingMbId: play.recordingMbId,
    duration: play.duration,
    artistNames: play.artists.map((artist) => artist.artistName),
    artistMbIds: play.artists
      .map((artist) => artist.artistMbId)
      .filter((mbid): mbid is NonNullable<typeof mbid> => Boolean(mbid)),
    artists: play.artists.map((artist) => ({
      artistName: artist.artistName,
      artistMbId: artist.artistMbId,
    })),
    releaseName: play.releaseName,
    releaseMbId: play.releaseMbId,
    isrc: play.isrc,
    originUri: play.originUri,
  };
}

/** Mirror Aqua's music filters when showing a post before indexing completes. */
export function matchesMusic(song: PlayView, target: MusicTarget) {
  const sameId = (left: string, right: string) => left.toLowerCase().replace(/^mbid:/, "") === right.toLowerCase().replace(/^mbid:/, "");
  const sameName = (left: string | undefined, right: string) => !!left && left.toLowerCase() === right.toLowerCase();

  if (target.kind === "artist") {
    return song.artists.some((credit) => target.mbid && credit.artistMbId
      ? sameId(credit.artistMbId, target.mbid)
      : sameName(credit.artistName, target.name));
  }

  const id = target.kind === "album" ? song.releaseMbId : song.recordingMbId ?? song.trackMbId;

  if (id && target.mbid) return sameId(id, target.mbid);
  const name = target.kind === "album" ? song.releaseName : song.trackName;

  return sameName(name, target.name) && song.artists.some((credit) => sameName(credit.artistName, target.artist));
}
