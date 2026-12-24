import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Search } from "lucide-react";

import {
  MbNotFound,
  parseMbid,
  releasesOf,
  searchAlbums,
} from "~/lib/musicbrainz";
import { Card, Empty } from "./Card";
import { Cover } from "./Cover";

type Lookup<T> = { state: "loading" } | { state: "error"; message: string } | {
  state: "done";
  value: T;
};

/** Looks something up on MusicBrainz whenever `key` changes; no key, no lookup. */
export function useMusicBrainz<T>(
  key: string | undefined,
  load: (signal: AbortSignal) => Promise<T>,
  delay = 0,
) {
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<{ key?: string; lookup: Lookup<T> }>();

  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    setFound({ key, lookup: { state: "loading" } });
    const timer = setTimeout(async () => {
      let lookup: Lookup<T>;
      try {
        lookup = { state: "done", value: await load(controller.signal) };
      } catch (error) {
        lookup = {
          state: "error",
          message:
            error instanceof MbNotFound
              ? "MusicBrainz has no album with that ID."
              : error instanceof Error && !(error instanceof TypeError)
                ? error.message
                : "Couldn't reach MusicBrainz.",
        };
      }
      if (!controller.signal.aborted) setFound({ key, lookup });
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // The key stands in for the function's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const lookup: Lookup<T> | undefined =
    key === undefined
      ? undefined
      : found?.key === key
        ? found.lookup
        : { state: "loading" };

  return { lookup, retry: () => setAttempt((n) => n + 1) };
}

/** Says why it's slow once it is, which is nearly always MusicBrainz being busy. */
function Asking() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <Empty>
      {slow ? "MusicBrainz is busy. Still trying…" : "Asking MusicBrainz…"}
    </Empty>
  );
}

/** A lookup's result, or how it's going. */
export function Found<T>({
  lookup,
  retry,
  children,
}: ReturnType<typeof useMusicBrainz<T>> & {
  children: (value: T) => ReactNode;
}) {
  if (!lookup) return null;
  if (lookup.state === "done") return children(lookup.value);

  return (
    <div aria-live="polite">
      {lookup.state === "loading" ? (
        <Asking />
      ) : (
        <Empty>
          {lookup.message}{" "}
          <button
            type="button"
            onClick={retry}
            className="text-teal-700 underline dark:text-teal-300"
          >
            Try again
          </button>
        </Empty>
      )}
    </div>
  );
}

const row =
  "flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-teal-500/10";

function Row({ name, details }: { name: string; details: string[] }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block break-words font-medium">{name}</span>
      <span className="block break-words text-sm text-neutral-600 dark:text-teal-100/60">
        {details.join(" · ")}
      </span>
    </span>
  );
}

/** The first step: which album. */
export function AlbumSearch() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const text = query.trim();
  const pasted = parseMbid(text);
  const albums = useMusicBrainz(
    text.length >= 2 && !pasted ? text : undefined,
    (signal) => searchAlbums(text, signal),
    400,
  );

  /** A pasted ID, or a link to an album or one edition of it, goes straight there. */
  function type(value: string) {
    setQuery(value);
    const link = parseMbid(value);
    if (link?.kind === "release-group") {
      void navigate({ to: "/add", search: { album: link.id } });
    } else if (link && (!link.kind || link.kind === "release")) {
      void navigate({ to: "/add", search: { release: link.id } });
    }
  }

  return (
    <Card title="What did you play?">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-teal-600 dark:text-teal-300"
        />
        <input
          type="search"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => type(event.target.value)}
          placeholder="Album and artist"
          aria-label="Search MusicBrainz for an album"
          className="w-full rounded-full border border-teal-500/30 bg-white/70 py-2.5 pl-11 pr-4 outline-none transition placeholder:text-neutral-500 focus:border-teal-500 focus:ring-4 focus:ring-teal-500/20 dark:bg-gray-950/60 dark:placeholder:text-teal-100/40"
        />
      </div>
      <p className="mt-2 px-1 text-xs text-neutral-500 dark:text-teal-100/50">
        {pasted?.kind && !["release", "release-group"].includes(pasted.kind)
          ? `That's a link to a ${pasted.kind}, not an album.`
          : "Searches MusicBrainz. You can paste a link to an album there too. For one song, find an album or single it's on."}
      </p>
      <Found key={text} {...albums}>
        {(found) =>
          found.length === 0 ? (
            <Empty>No albums found.</Empty>
          ) : (
            <ul aria-label="Albums" className="-mx-2 mt-3">
              {found.map((album) => (
                <li key={album.id}>
                  <Link to="/add" search={{ album: album.id }} className={row}>
                    <Cover releaseMbId={album.id} kind="release-group" />
                    <Row name={album.name} details={album.details} />
                  </Link>
                </li>
              ))}
            </ul>
          )
        }
      </Found>
    </Card>
  );
}

/** The second step: which edition, as their tracks differ. Skipped when there's one. */
export function EditionList({ albumId }: { albumId: string }) {
  const navigate = useNavigate();
  const editions = useMusicBrainz(albumId, async (signal) => {
    const found = await releasesOf("release-group", albumId, signal);
    if (found.length === 0) throw new MbNotFound();
    return found;
  });
  const { lookup } = editions;
  const only =
    lookup?.state === "done" && lookup.value.length === 1
      ? lookup.value[0].id
      : undefined;
  useEffect(() => {
    if (only)
      void navigate({ to: "/add", search: { release: only }, replace: true });
  }, [only, navigate]);

  return (
    <Card title="Which edition?" action={<BackToSearch />}>
      <p className="text-sm text-neutral-600 dark:text-teal-100/60">
        Pick the one you have, or any with the same tracks.
      </p>
      <Found {...editions}>
        {(found) => (
          <ul aria-label="Editions" className="-mx-2 mt-3">
            {found.map((edition) => (
              <li key={edition.id}>
                <Link
                  to="/add"
                  search={{ release: edition.id }}
                  className={row}
                >
                  <Cover releaseMbId={edition.id} exact />
                  <Row
                    name={
                      edition.disambiguation
                        ? `${edition.name} (${edition.disambiguation})`
                        : edition.name
                    }
                    details={edition.details}
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Found>
    </Card>
  );
}

export function BackToSearch() {
  return (
    <Link
      to="/add"
      className="inline-flex shrink-0 items-center gap-1 text-sm text-teal-700 hover:underline dark:text-teal-300"
    >
      <ArrowLeft aria-hidden className="size-3.5" /> Search again
    </Link>
  );
}
