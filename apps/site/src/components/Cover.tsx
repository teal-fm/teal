import { useCallback, useEffect, useRef, useState } from "react";
import { Disc3 } from "lucide-react";

import { coverUrl } from "~/lib/format";

/** Release artwork from the Cover Art Archive, or a quiet disc when there is none. */
export function Cover({
  releaseMbId,
  fallbackMbId,
  size = 44,
}: {
  releaseMbId?: string;
  /** Another edition's artwork, tried when this release's own is missing. */
  fallbackMbId?: string;
  size?: number;
}) {
  // 0 shows releaseMbId; 1 shows fallbackMbId once the first has failed.
  const [stage, setStage] = useState(0);
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const activeMbId = stage === 0 ? releaseMbId : fallbackMbId;
  const src = coverUrl(activeMbId, size > 120 ? 500 : 250);

  const failOrFallback = useCallback(() => {
    if (stage === 0 && fallbackMbId && fallbackMbId !== releaseMbId) {
      setStage(1);
    } else {
      setFailed(true);
    }
  }, [stage, fallbackMbId, releaseMbId]);

  // A 404 that lands before hydration never reaches onError. Re-check when the
  // displayed image changes, so one switched to after the fact is caught too.
  useEffect(() => {
    if (activeMbId && img.current?.complete && img.current.naturalWidth === 0)
      failOrFallback();
  }, [activeMbId, failOrFallback]);

  return (
    <span
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-md bg-teal-500/15 text-teal-600/60 dark:text-teal-300/40"
      style={{ width: size, height: size }}
    >
      <Disc3 aria-hidden className="size-1/2" />
      {src && !failed && (
        <img
          ref={img}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={failOrFallback}
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </span>
  );
}
