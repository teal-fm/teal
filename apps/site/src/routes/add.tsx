import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";

import { SignInForm } from "~/components/Account";
import { AddListens } from "~/components/AddListens";
import { AlbumSearch, EditionList } from "~/components/AlbumPicker";
import { Card, Empty } from "~/components/Card";
import { Header } from "~/components/Header";
import { useAuth } from "~/lib/auth";
import { mbid } from "~/lib/format";

/** Which step it's on is in the URL, so it survives going back and signing in. */
export const Route = createFileRoute("/add")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { album?: string; release?: string } => ({
    album: mbid(typeof search.album === "string" ? search.album : undefined),
    release: mbid(
      typeof search.release === "string" ? search.release : undefined,
    ),
  }),
  head: () => ({ meta: [{ title: "Add listens · teal.fm" }] }),
  component: AddPage,
});

function AddPage() {
  const { auth } = useAuth();

  return (
    <>
      <Header signInBelow={auth.status === "signed-out"} />
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="font-display text-4xl font-medium">Add listens</h1>
        <p className="mb-6 mt-2 text-neutral-600 dark:text-teal-100/60">
          Played a CD, a record or a tape? Find the album and add what you heard
          to your listens.
        </p>
        <Steps />
      </main>
    </>
  );
}

function Steps() {
  const { auth } = useAuth();
  const { album, release } = Route.useSearch();
  // A sign-in that expires mid-save mustn't take away what did and didn't save.
  const [ready, setReady] = useState(false);
  if (auth.status === "signed-in" && !ready) setReady(true);

  if (!ready) {
    if (auth.status === "signed-out") {
      return (
        <Card title="Sign in to add listens">
          <SignInForm className="max-w-sm">
            Listens you add are saved to your own account.
          </SignInForm>
        </Card>
      );
    }
    return (
      <Empty>
        {auth.status === "unavailable"
          ? "Signing in isn't available right now, so listens can't be added."
          : "Checking your sign-in…"}
      </Empty>
    );
  }
  if (release) return <AddListens key={release} releaseId={release} />;
  if (album) return <EditionList key={album} albumId={album} />;

  return <AlbumSearch />;
}
