import { createFileRoute } from "@tanstack/react-router";

import { MusicPage, musicSearch } from "~/components/MusicPage";
import { getMusicPage } from "~/lib/api";

export const Route = createFileRoute("/artist/$artist")({
  validateSearch: musicSearch,
  loaderDeps: ({ search }) => ({
    period: search.period ?? "all",
    self: search.self,
  }),
  loader: ({ params, deps }) =>
    getMusicPage({
      data: { music: { artist: params.artist }, period: deps.period },
    }),
  head: ({ loaderData, params }) => ({
    meta: [{ title: `${loaderData?.stats.artist ?? params.artist} · teal.fm` }],
  }),
  component: ArtistPage,
});

function ArtistPage() {
  const data = Route.useLoaderData();
  const { self } = Route.useSearch();

  return (
    <MusicPage
      data={data}
      title={data.stats.artist ?? data.music.artist}
      filter={{ self }}
    />
  );
}
