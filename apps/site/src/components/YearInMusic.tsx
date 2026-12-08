import { useState, type FormEvent, type ReactNode } from "react";
import { useRouterState } from "@tanstack/react-router";
import { ArrowRight, Sparkles, X } from "lucide-react";

import { useAuth, useOwns } from "~/lib/auth";

const SITE = "https://yearinmusic.teal.fm";
const YEAR = 2026;
const DISMISSED = `yim-${YEAR}-dismissed`;

/**
 * Runs before paint, so a banner someone dismissed never flashes back in.
 * The CSS that hides it keys off this attribute.
 */
export const YEAR_IN_MUSIC_SCRIPT = `try{if(localStorage.getItem("${DISMISSED}"))document.documentElement.dataset.yimDismissed=""}catch{}`;

function dismiss() {
  document.documentElement.dataset.yimDismissed = "";
  try {
    localStorage.setItem(DISMISSED, "1");
  } catch {
    // Storage blocked: it stays hidden until the next page load.
  }
}

/** The dismissible note atop every page but the home page, which has its own. */
export function YearInMusicBanner() {
  // The rendered page, not the pending location, so it never swaps mid-navigation.
  const onHome = useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === "/"),
  });
  if (onHome) return null;

  return (
    <div className="yim-banner relative bg-teal-700 text-white dark:bg-teal-900">
      <a
        href={`${SITE}/`}
        className="group flex items-center justify-center gap-2 py-2 pl-4 pr-12 text-center text-sm font-medium transition-colors hover:bg-teal-800"
      >
        <Sparkles aria-hidden className="size-4 shrink-0 text-teal-200" />
        <span>
          Your {YEAR} Year in Music is out now
          <span className="hidden sm:inline">: see what you listened to</span>
        </span>
        <ArrowRight
          aria-hidden
          className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
        />
      </a>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={dismiss}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-teal-100 transition-colors hover:bg-white/15 hover:text-white"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}

/* Stickers from the Year in Music site: a white die-cut edge, then ink. */
const INK = "#1c1b18";
const PAPER = "#fbf8f1";
const CORAL = "#ff8a6b";
const MUSTARD = "#f7c95c";

function Sticker({
  tilt,
  className,
  children,
}: {
  tilt: number;
  className: string;
  children: ReactNode;
}) {
  return (
    <div
      aria-hidden
      style={{ rotate: `${tilt}deg` }}
      className={`pointer-events-none absolute z-20 hidden select-none drop-shadow-[2px_3px_0_var(--yim-shadow)] sm:block ${className}`}
    >
      {children}
    </div>
  );
}

const BOLT = "M39 7 L14 39 H32 L25 65 L50 32 H32 Z";
const HEART =
  "M38 58 C23 47, 13 38, 13 26 C13 17, 20 12, 27 12 C33 12, 36.5 16, 38 20 C39.5 16, 43 12, 49 12 C56 12, 63 17, 63 26 C63 38, 53 47, 38 58 Z";
const PETALS: [number, number][] = [
  [36, 18],
  [52, 27],
  [52, 45],
  [36, 54],
  [20, 45],
  [20, 27],
];

function Stickers() {
  return (
    <>
      <svg aria-hidden className="absolute size-0">
        <filter id="yim-sketch" x="-6%" y="-6%" width="112%" height="112%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.042"
            numOctaves="2"
            seed="11"
            result="noise"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="1.25"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </svg>
      <Sticker tilt={12} className="-right-6 -top-7">
        <svg viewBox="0 0 64 72" fill="none" className="h-14 w-12">
          <g filter="url(#yim-sketch)">
            <path d={BOLT} fill={CORAL} stroke={PAPER} strokeWidth="10" strokeLinejoin="round" />
            <path d={BOLT} fill={CORAL} stroke={INK} strokeWidth="2.8" strokeLinejoin="round" />
            <path d="M35 16 L24 32" stroke={PAPER} strokeWidth="2" strokeLinecap="round" opacity="0.7" />
          </g>
        </svg>
      </Sticker>
      <Sticker tilt={-8} className="-bottom-6 right-5">
        <svg viewBox="0 0 72 72" fill="none" className="size-14">
          <g filter="url(#yim-sketch)">
            <g stroke={PAPER} strokeWidth="8" fill={PAPER}>
              {PETALS.map(([cx, cy]) => (
                <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="10" />
              ))}
            </g>
            <g fill={CORAL} stroke={INK} strokeWidth="2.5">
              {PETALS.map(([cx, cy]) => (
                <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="10" />
              ))}
            </g>
            <circle cx="36" cy="36" r="12" fill={MUSTARD} stroke={INK} strokeWidth="2.6" />
            <circle cx="32" cy="34" r="1.6" fill={INK} />
            <circle cx="40" cy="34" r="1.6" fill={INK} />
            <path d="M32 39 C34 42, 38 42, 40 39" stroke={INK} strokeWidth="2" strokeLinecap="round" />
          </g>
        </svg>
      </Sticker>
      <Sticker tilt={-10} className="-bottom-6 -left-5">
        <svg viewBox="0 0 76 72" fill="none" className="h-12 w-13">
          <g filter="url(#yim-sketch)">
            <path d={HEART} fill={CORAL} stroke={PAPER} strokeWidth="10" strokeLinejoin="round" />
            <path d={HEART} fill={CORAL} stroke={INK} strokeWidth="2.8" strokeLinejoin="round" />
            <path d="M18 10 L14 6 M58 10 L62 6 M38 4 V8" stroke={INK} strokeWidth="2.2" strokeLinecap="round" />
          </g>
        </svg>
      </Sticker>
    </>
  );
}

/** The striped strip of tape holding the card down. */
function Tape() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 88 26"
      fill="none"
      className="pointer-events-none absolute -top-2.5 left-8 h-5 w-16 -rotate-2"
    >
      <g filter="url(#yim-sketch)">
        <path
          d="M5 3 L1 7 L4 12 L1 17 L5 22 L83 21 L87 16 L84 11 L87 6 L83 2 Z"
          fill="var(--yim-accent)"
          fillOpacity="0.48"
          stroke="var(--yim-ink)"
          strokeOpacity="0.45"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M13 20 L21 4 M27 20 L35 4 M41 20 L49 4 M55 20 L63 4 M69 20 L77 4"
          stroke="var(--yim-ink)"
          strokeOpacity="0.28"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

/**
 * The home page's call to action, under the tagline: the Year in Music
 * site's own handle card, which opens your recap there.
 */
export function YearInMusicCallout() {
  const { auth } = useAuth();
  const signedInHandle =
    auth.status === "signed-in" ? auth.profile?.handle : undefined;
  const [handle, setHandle] = useState("");
  const [error, setError] = useState("");
  const value = handle || signedInHandle || "";

  function submit(event: FormEvent) {
    event.preventDefault();
    const actor = value
      .trim()
      .replace(/^@/, "")
      .replace(/^https?:\/\/bsky\.app\/profile\//, "");
    if (!actor) {
      setError("type your atmosphere handle first");
      return;
    }
    window.location.assign(`${SITE}/wrapped/${encodeURIComponent(actor)}`);
  }

  return (
    <div className="yim relative mt-2 w-full max-w-2xl text-left">
      <div
        aria-hidden
        className="yim-hatch pointer-events-none absolute inset-0 translate-x-2 translate-y-2"
      />
      <Stickers />
      <form onSubmit={submit} noValidate className="yim-cutout relative p-4 sm:p-6">
        <Tape />
        <p className="font-hand mb-3 text-3xl leading-none sm:text-4xl">
          your{" "}
          <span className="text-[var(--yim-pop)]">{YEAR}</span> in music is
          here.
        </p>
        <label
          htmlFor="yim-handle"
          className="font-plan mb-2 block text-sm opacity-75"
        >
          your atmosphere (bluesky, tangled, etc.) handle
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="flex min-h-12 flex-1 items-center gap-1.5 rounded-xl border-2 border-[var(--yim-ink)] bg-[var(--yim-bg)] px-4">
            <span aria-hidden className="font-plan text-lg font-medium opacity-55">
              @
            </span>
            <input
              id="yim-handle"
              value={value}
              onChange={(event) => {
                setHandle(event.target.value);
                if (error) setError("");
              }}
              placeholder="you.bsky.social"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
              aria-invalid={!!error}
              aria-describedby={error ? "yim-handle-error" : undefined}
              className="min-w-0 flex-1 bg-transparent text-lg font-medium outline-none placeholder:text-[var(--yim-ink)]/40"
            />
          </div>
          <button
            type="submit"
            className="min-h-12 rounded-xl border-2 border-[var(--yim-ink)] bg-[var(--yim-accent)] px-6 text-base font-bold text-[#221f1c] shadow-[3px_3px_0_var(--yim-shadow)] transition-transform hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--yim-ink)] active:translate-y-0"
          >
            play my year &rarr;
          </button>
        </div>
        <p
          id="yim-handle-error"
          role="alert"
          className="font-plan mt-2 min-h-5 pl-1 text-xs font-medium text-[var(--yim-pop)]"
        >
          {error}
        </p>
        <a
          href={`${SITE}/global-wrapped/${YEAR}`}
          className="font-plan mt-1 inline-block text-xs uppercase tracking-[0.12em] underline decoration-1 underline-offset-4 hover:opacity-75"
        >
          see what everyone on teal.fm played &rarr;
        </a>
      </form>
    </div>
  );
}

/** On your own profile, a link to your recap. */
export function YearInMusicLink({
  did,
  handle,
}: {
  did: string;
  handle?: string;
}) {
  if (!useOwns(did)) return null;

  return (
    <a
      href={`${SITE}/wrapped/${encodeURIComponent(handle ?? did)}`}
      className="group mt-3 inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 py-1 pl-2.5 pr-3 text-sm font-medium text-teal-800 transition-colors hover:bg-teal-500/20 dark:text-teal-200"
    >
      <Sparkles aria-hidden className="size-3.5 shrink-0" />
      View your {YEAR} in music
      <ArrowRight
        aria-hidden
        className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
      />
    </a>
  );
}
