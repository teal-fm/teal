import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "~/components/LibraryPage";
import { getLibraryProfile } from "~/lib/api";
import { libraryTitle } from "~/lib/format";
import { librarySearch } from "~/lib/library";

export const Route = createFileRoute(
  "/profile_/$handle/library_/artist/$artist",
)({
  validateSearch: (search: Record<string, unknown>) =>
    librarySearch(search, { artist: "-" }),
  loader: ({ params }) => getLibraryProfile({ data: { actor: params.handle } }),
  head: ({ loaderData, params }) => ({
    meta: [
      {
        title: `${params.artist} · ${libraryTitle(loaderData)} · teal.fm`,
      },
    ],
  }),
  component: LibraryArtist,
});

function LibraryArtist() {
  const { artist } = Route.useParams();

  return (
    <LibraryPage
      profile={Route.useLoaderData()}
      search={Route.useSearch()}
      music={{ artist }}
    />
  );
}
