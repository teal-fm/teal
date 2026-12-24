import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "~/components/LibraryPage";
import { getLibraryProfile } from "~/lib/api";
import { libraryTitle } from "~/lib/format";
import { librarySearch } from "~/lib/library";

export const Route = createFileRoute(
  "/profile_/$handle/library_/album/$artist/$album",
)({
  validateSearch: (search: Record<string, unknown>) =>
    librarySearch(search, { artist: "-", release: "-" }),
  loader: ({ params }) => getLibraryProfile({ data: { actor: params.handle } }),
  head: ({ loaderData, params }) => ({
    meta: [
      {
        title: `${params.album} by ${params.artist} · ${libraryTitle(loaderData)} · teal.fm`,
      },
    ],
  }),
  component: LibraryAlbum,
});

function LibraryAlbum() {
  const { artist, album } = Route.useParams();

  return (
    <LibraryPage
      profile={Route.useLoaderData()}
      search={Route.useSearch()}
      music={{ artist, release: album }}
    />
  );
}
