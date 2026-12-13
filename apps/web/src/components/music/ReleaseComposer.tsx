import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AlbumSummary, AlbumView } from "@teal/lexicons/src/fm/teal/music/defs";
import { getAlbum, getPlayByUri, type MusicTarget, type SocialPostView } from "@teal/client/teal/api";
import { matchesMusic } from "@teal/client/teal/social";
import { Composer } from "~/components/compose/Composer";
import { ErrorNotice, Loading } from "~/ds";

export type ReleaseChoices = { album?: AlbumView; releases?: AlbumSummary[] };

/** Use the representative listen to keep the full recording, edition and artist credits. */
export function ReleaseComposer({
  target,
  album,
  releases,
  onPublished,
}: ReleaseChoices & {
  target: MusicTarget;
  onPublished: (post: SocialPostView) => void;
}) {
  const [releaseId, setReleaseId] = useState(releases?.[0]?.mbid);
  const [selection, setSelection] = useState("");

  const release = useQuery({
    queryKey: ["post-release", releaseId],
    queryFn: () => getAlbum(releaseId!, 1).then((result) => result.album),
    enabled: !album && !!releaseId,
  });

  const tracks = (album ?? release.data)?.tracks.filter((song) => !!song.uri) ?? [];
  const uri = tracks.find((song) => song.uri === selection)?.uri ?? tracks[0]?.uri;

  const track = useQuery({
    queryKey: ["play", uri],
    queryFn: () => getPlayByUri(uri!).then((result) => result.play),
    enabled: !!uri,
  });

  const mismatch = track.data && !matchesMusic(track.data, target);

  return (
    <>
      {releases?.length ? (
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
          Release
          <select
            value={releaseId}
            className="h-11 w-full rounded-xl border border-hair bg-glass px-3 text-base"
            onChange={(event) => setReleaseId(releases.find((item) => item.mbid === event.target.value)?.mbid)}
          >
            {releases.map((item) => (
              <option key={item.mbid} value={item.mbid}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {release.isLoading ? (
        <Loading />
      ) : release.isError ? (
        <ErrorNotice title="Tracks didn’t load" onRetry={() => release.refetch()} />
      ) : !tracks.length ? (
        <p className="text-sm text-ink-2">No indexed songs on this release yet.</p>
      ) : (
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
          Song
          <select
            value={uri}
            onChange={(event) => setSelection(event.target.value)}
            className="h-11 w-full rounded-xl border border-hair bg-glass px-3 text-base"
          >
            {tracks.map((item) => (
              <option key={item.uri} value={item.uri}>
                {item.name} · {item.artistName}
              </option>
            ))}
          </select>
        </label>
      )}
      {track.isLoading ? (
        <Loading label="Loading song" />
      ) : track.isError ? (
        <ErrorNotice title="Song didn’t load" onRetry={() => track.refetch()} />
      ) : null}
      {mismatch ? <p role="status" className="text-sm text-ink-2">This song isn’t credited to {target.name}. Choose another song.</p> : null}
      <Composer track={mismatch ? null : track.data} onPublished={onPublished} />
    </>
  );
}
