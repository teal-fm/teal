import { createContext, useContext, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";

import type { LibrarySearch } from "~/lib/library";
import type { Music } from "~/lib/types";

/** Shared listen rows normally open public pages. Inside a library they
 * follow its owner, dates and any album the tracks are limited to. */
export const LibraryLinks = createContext<{
  handle: string;
  search: LibrarySearch;
  release?: string;
} | null>(null);

/**
 * Links to the artist, track and album pages. Those are found by the play's
 * first artist, so without one the text stays plain.
 */
export function ArtistLink({ artist }: { artist: string }) {
  const library = useContext(LibraryLinks);
  if (library)
    return (
      <LibraryLink {...library} music={{ artist }}>
        {artist}
      </LibraryLink>
    );

  return (
    <Link to="/artist/$artist" params={{ artist }} className="hover:underline">
      {artist}
    </Link>
  );
}

export function TrackLink({
  artist,
  track,
}: {
  artist?: string;
  track: string;
}) {
  const library = useContext(LibraryLinks);
  if (!artist) return track;
  if (library)
    return (
      <LibraryLink {...library} music={{ artist, track, release: library.release }}>
        {track}
      </LibraryLink>
    );

  return (
    <Link
      to="/track/$artist/$track"
      params={{ artist, track }}
      className="hover:underline"
    >
      {track}
    </Link>
  );
}

export function AlbumLink({
  artist,
  album,
}: {
  artist?: string;
  album: string;
}) {
  const library = useContext(LibraryLinks);
  if (!artist) return album;
  if (library)
    return (
      <LibraryLink {...library} music={{ artist, release: album }}>
        {album}
      </LibraryLink>
    );

  return (
    <Link
      to="/album/$artist/$album"
      params={{ artist, album }}
      className="hover:underline"
    >
      {album}
    </Link>
  );
}

/** Public lists link only the primary artist, whose ranking counts the play. */
export function ArtistNames({ artists }: { artists: string[] }) {
  const library = useContext(LibraryLinks);
  const [first, ...rest] = artists;
  if (!first) return "Unknown artist";

  return (
    <>
      <ArtistLink artist={first} />
      {rest.map((name, index) => (
        <span key={index}>
          {", "}
          {library ? <ArtistLink artist={name} /> : name}
        </span>
      ))}
    </>
  );
}

/**
 * Links to an artist, album or track within someone's library. `search` is the
 * range to open it on.
 */
export function LibraryLink({
  handle,
  music: { artist, track, release },
  search,
  className = "hover:underline",
  children,
}: {
  handle: string;
  music: Music;
  search: LibrarySearch;
  className?: string;
  children: ReactNode;
}) {
  if (track)
    return (
      <Link
        to="/profile/$handle/library/track/$artist/$track"
        params={{ handle, artist, track }}
        search={{ ...search, album: release }}
        className={className}
      >
        {children}
      </Link>
    );
  if (release)
    return (
      <Link
        to="/profile/$handle/library/album/$artist/$album"
        params={{ handle, artist, album: release }}
        search={search}
        className={className}
      >
        {children}
      </Link>
    );

  return (
    <Link
      to="/profile/$handle/library/artist/$artist"
      params={{ handle, artist }}
      search={search}
      className={className}
    >
      {children}
    </Link>
  );
}
