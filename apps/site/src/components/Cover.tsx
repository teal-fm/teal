import { useEffect, useRef, useState } from "react";
import { Disc3 } from "lucide-react";

import { coverUrl, mbid } from "~/lib/format";
import { releaseGroupOf } from "~/lib/musicbrainz";

/**
 * Release artwork from the Cover Art Archive. An edition without any borrows
 * its release group's, and a quiet disc stands in when there is none at all.
 */
export function Cover({
  releaseMbId,
  kind = "release",
  size = 44,
  exact = false,
}: {
  releaseMbId?: string;
  /** What the ID is: one edition's, or a release group's, which has no fallback. */
  kind?: "release" | "release-group";
  size?: number;
  /** Only this edition's own artwork, for telling editions apart. */
  exact?: boolean;
}) {
  const pixels = size > 120 ? 500 : 250;
  const own = coverUrl(releaseMbId, pixels, kind);
  // What to show once `own` has failed; no src is the disc.
  const [fallback, setFallback] = useState<{ own: string; src?: string }>();
  const src = own && fallback?.own === own ? fallback.src : own;
  const img = useRef<HTMLImageElement>(null);

  const onError = () => {
    const id = mbid(releaseMbId);
    if (!own || !id) return;
    setFallback({ own });
    if (exact || kind === "release-group" || src !== own) return;
    void releaseGroupOf(id).then((group) => {
      if (group)
        setFallback({ own, src: coverUrl(group, pixels, "release-group") });
    });
  };

  // A 404 that lands before hydration never reaches onError.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the server-rendered image can fail early.
  useEffect(() => {
    if (img.current?.complete && img.current.naturalWidth === 0) onError();
  }, []);

  return (
    <span
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-teal-500/15 text-teal-600/60 dark:text-teal-300/40"
      style={{ width: size, height: size }}
    >
      <Disc3 aria-hidden className="size-1/2" />
      {src && (
        <img
          key={src}
          ref={img}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={onError}
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </span>
  );
}
