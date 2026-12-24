import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "~/components/LibraryPage";
import { getLibraryProfile } from "~/lib/api";
import { libraryTitle } from "~/lib/format";
import { librarySearch } from "~/lib/library";

export const Route = createFileRoute("/profile_/$handle/library")({
  validateSearch: (search: Record<string, unknown>) => librarySearch(search),
  // Only who it is. The browser loads the rest, since the server can't know
  // which time zone the visitor's days are in.
  loader: ({ params }) => getLibraryProfile({ data: { actor: params.handle } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${libraryTitle(loaderData)} · teal.fm` }],
  }),
  component: Library,
});

function Library() {
  return (
    <LibraryPage profile={Route.useLoaderData()} search={Route.useSearch()} />
  );
}
