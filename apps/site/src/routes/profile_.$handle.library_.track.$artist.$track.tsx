import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "~/components/LibraryPage";
import { getLibraryProfile } from "~/lib/api";
import { searchText } from "~/lib/dateRange";
import { libraryTitle } from "~/lib/format";
import { librarySearch } from "~/lib/library";

export const Route = createFileRoute(
  "/profile_/$handle/library_/track/$artist/$track",
)({
  validateSearch: (search: Record<string, unknown>) => ({
    ...librarySearch(search, { artist: "", track: "-" }),
    // Only the track's plays on this album, as the album's page counts them.
    album: searchText(search.album),
  }),
  loader: ({ params }) => getLibraryProfile({ data: { actor: params.handle } }),
  head: ({ loaderData, params }) => ({
    meta: [
      {
        title: `${params.track} by ${params.artist} · ${libraryTitle(loaderData)} · teal.fm`,
      },
    ],
  }),
  component: LibraryTrack,
});

function LibraryTrack() {
  const { artist, track } = Route.useParams();
  const search = Route.useSearch();

  return (
    <LibraryPage
      profile={Route.useLoaderData()}
      search={search}
      music={{ artist, track, release: search.album }}
    />
  );
}
