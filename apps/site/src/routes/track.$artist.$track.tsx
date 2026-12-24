import { createFileRoute } from "@tanstack/react-router";

import { AlbumLink, ArtistLink } from "~/components/MusicLinks";
import { MusicPage, musicSearch } from "~/components/MusicPage";
import { getMusicPage } from "~/lib/api";

export const Route = createFileRoute("/track/$artist/$track")({
  validateSearch: musicSearch,
  loaderDeps: ({ search }) => ({
    period: search.period ?? "all",
  }),
  loader: ({ params, deps }) =>
    getMusicPage({
      data: {
        music: { artist: params.artist, track: params.track },
        period: deps.period,
      },
    }),
  head: ({ loaderData, params }) => {
    const track = loaderData?.stats.trackName ?? params.track;
    const artist = loaderData?.stats.artist ?? params.artist;

    return { meta: [{ title: `${track} by ${artist} · teal.fm` }] };
  },
  component: TrackPage,
});

function TrackPage() {
  const data = Route.useLoaderData();
  const { music, stats } = data;
  const artist = stats.artist ?? music.artist;

  return (
    <MusicPage data={data} title={stats.trackName ?? music.track ?? ""}>
      <p className="mt-1 break-words text-lg">
        <ArtistLink artist={artist} />
      </p>
      {stats.releaseName && (
        <p className="break-words text-neutral-600 dark:text-teal-100/60">
          <AlbumLink artist={artist} album={stats.releaseName} />
        </p>
      )}
    </MusicPage>
  );
}
