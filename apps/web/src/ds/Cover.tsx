import { useEffect, useRef, useState, type CSSProperties } from "react";
import { coverArtUrl, getReleaseGroupCoverArtUrl } from "@teal/client/teal/api";
import { cn } from "@teal/client/utils";

import { useAmbient } from "./ambient";

const sleeves = ["#b8eadb", "#ffe5ad", "#cebff9", "#ffbca6", "#badaff", "#ffcbd9"];

function Sleeve({ seed }: { seed: string }) {
  const color = sleeves[Array.from(seed).reduce((n, c) => n + c.charCodeAt(0), 0) % sleeves.length];

  return (
    <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
      <rect width="100" height="100" fill={color} />
      <circle cx="50" cy="50" r="34" fill="#173830" />
      <path d="M50 50 19 36Q25 23 39 18ZM50 50 81 64Q75 77 61 82Z" fill="#375b52" />
      {[30, 26, 20].map((r) => <circle key={r} cx="50" cy="50" r={r} fill="none" stroke="#fff" strokeWidth=".6" opacity=".3" />)}
      <circle cx="50" cy="50" r="13" fill={color} />
      <circle cx="50" cy="50" r="3" fill="#173830" />
    </svg>
  );
}

export function coverUri(releaseMbId?: string, size = 500) {
  return coverArtUrl(releaseMbId, size);
}

let nextKey = 0;

const otherSize = (uri: string) =>
  uri.replace(/front-(250|500)$/, (_, n) => `front-${n === "250" ? 500 : 250}`);

/**
 * Square release artwork, with a quiet disc placeholder when there is none.
 * A missing release cover tries its release group, then the other thumbnail
 * size, and the archive's streaky failures get a couple of delayed retries.
 */
export function Cover({
  releaseMbId,
  uri,
  size,
  radius = 12,
  className,
  style,
  label,
  eager,
  ambient,
}: {
  releaseMbId?: string;
  uri?: string;
  /** A fixed size in pixels; omit to fill the parent's width. */
  size?: number;
  radius?: number;
  className?: string;
  style?: CSSProperties;
  /** Names the image; unlabelled covers sit beside text that names the album. */
  label?: string;
  /** Load straight away, for covers above the fold. */
  eager?: boolean;
  /** Feed the page's backdrop while this cover is near the middle of the screen, for covers in long lists. */
  ambient?: boolean;
}) {
  const artSize = size && size <= 250 ? 250 : 500;
  const primary = uri ?? coverUri(releaseMbId, artSize);
  const [fallback, setFallback] = useState<{ from: string; uri?: string }>();
  const [failed, setFailed] = useState<string[]>([]);
  const [retried, setRetried] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<string>();
  const restarts = useRef(0);
  const checked = useRef<string>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const source = primary && fallback?.from === primary ? fallback.uri : primary;

  const page = useAmbient();
  const frame = useRef<HTMLSpanElement>(null);
  const [key] = useState(() => `cover-${nextKey++}`);
  const backdropUri = ambient ? coverUri(releaseMbId) ?? uri : undefined;
  useEffect(() => {
    if (!page || !backdropUri || !frame.current) return;
    page.register(key, { uri: backdropUri, node: frame.current });

    return () => page.unregister(key);
  }, [page, key, backdropUri]);

  const retry = (target: string) => {
    if (retried.includes(target)) {
      setFailed((current) => [...current, target]);
      const other = otherSize(target);

      if (other !== target && !failed.includes(other)) {
        setFallback({ from: primary ?? target, uri: other });
      } else if (!timer.current && restarts.current < 2) {
        timer.current = setTimeout(() => {
          timer.current = null;
          restarts.current += 1;
          setFallback(undefined);
          setFailed([]);
          setRetried([]);
          setAttempt((n) => n + 1);
        }, 20000 * (restarts.current + 1));
      }

      return;
    }

    setRetried((current) => [...current, target]);
    setTimeout(() => setAttempt((n) => n + 1), 1200);
  };

  const onError = () => {
    if (!source) return;

    if (source === primary && !uri && releaseMbId && fallback?.from !== primary) {
      setFallback({ from: primary, uri: primary });
      void getReleaseGroupCoverArtUrl(releaseMbId, artSize).then((next) => {
        if (next && next !== primary) setFallback({ from: primary, uri: next });
        else retry(primary);
      });

      return;
    }

    retry(source);
  };

  const src = source && !failed.includes(source) ? source : undefined;

  return (
    <span
      ref={frame}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("relative block aspect-square shrink-0 overflow-hidden bg-fill", !size && "w-full", className)}
      style={{ borderRadius: radius, ...(size ? { width: size, height: size } : null), ...style }}
    >
      {/* The disc sits underneath, so a cover that's loading or failing never leaves a hole. */}
      {loaded !== src || !src ? <Sleeve seed={releaseMbId ?? uri ?? label ?? "teal"} /> : null}
      {src ? (
        <img
          key={`${src}#${attempt}`}
          src={src}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          // A server-rendered image can finish before hydration attaches these handlers.
          ref={(img) => {
            const key = `${src}#${attempt}`;

            if (!img?.complete || checked.current === key) return;
            checked.current = key;

            if (img.naturalWidth > 0) setLoaded(src);
            else onError();
          }}
          onLoad={() => setLoaded(src)}
          onError={onError}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-200",
            loaded === src ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
    </span>
  );
}
