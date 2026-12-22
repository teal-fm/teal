import { createFileRoute } from "@tanstack/react-router";

import { ArtistLink } from "~/components/MusicLinks";
import { MusicPage, musicSearch } from "~/components/MusicPage";
import { getMusicPage } from "~/lib/api";

export const Route = createFileRoute("/album/$artist/$album")({
  validateSearch: musicSearch,
  loaderDeps: ({ search }) => ({
    period: search.period ?? "all",
    self: search.self,
  }),
  loader: ({ params, deps }) =>
    getMusicPage({
      data: {
        music: { artist: params.artist, release: params.album },
        period: deps.period,
      },
    }),
  head: ({ loaderData, params }) => {
    const album = loaderData?.stats.releaseName ?? params.album;
    const artist = loaderData?.stats.artist ?? params.artist;

    return { meta: [{ title: `${album} by ${artist} · teal.fm` }] };
  },
  component: AlbumPage,
});

function AlbumPage() {
  const data = Route.useLoaderData();
  const { self } = Route.useSearch();
  const { music, stats } = data;

  return (
    <MusicPage
      data={data}
      title={stats.releaseName ?? music.release ?? ""}
      filter={{ self }}
    >
      <p className="mt-1 break-words text-lg">
        {stats.creditOnly ? (
          stats.artist
        ) : (
          <ArtistLink artist={stats.artist ?? music.artist} />
        )}
      </p>
    </MusicPage>
  );
}
