import { Link } from "@tanstack/react-router";

/**
 * Links to the artist, track and album pages. Those are found by the play's
 * first artist, so without one the text stays plain.
 */
export function ArtistLink({ artist }: { artist: string }) {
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
  if (!artist) return track;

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
  if (!artist) return album;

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

/** A play's artists. Only the first has its plays counted, so only it links. */
export function ArtistNames({ artists }: { artists: string[] }) {
  const [first, ...rest] = artists;
  if (!first) return "Unknown artist";

  return (
    <>
      <ArtistLink artist={first} />
      {rest.map((name) => `, ${name}`).join("")}
    </>
  );
}
