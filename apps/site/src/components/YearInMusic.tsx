import { useRouterState } from "@tanstack/react-router";
import { ArrowRight, Sparkles, X } from "lucide-react";

import { useOwns } from "~/lib/auth";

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

/**
 * The home page's call to action, under the tagline, drawn like the Year in
 * Music site: a handwritten line over a scribble, then a mustard sticker.
 */
export function YearInMusicCallout() {
  return (
    <a
      href={`${SITE}/`}
      className="group mt-2 flex flex-col items-center gap-7 outline-none"
    >
      <span className="relative px-2">
        <span className="font-hand whitespace-nowrap text-[1.75rem] text-teal-700 sm:text-5xl dark:text-teal-300">
          year in music is here
        </span>
        <svg
          aria-hidden
          viewBox="0 0 300 12"
          preserveAspectRatio="none"
          className="absolute -bottom-2 left-0 h-3 w-full"
        >
          <path
            d="M3 6 C 60 3, 120 8, 180 5 S 270 4, 297 6"
            fill="none"
            stroke="#e9a23b"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <path
            d="M20 10 C 90 8, 170 11, 280 9"
            fill="none"
            stroke="#e9a23b"
            strokeOpacity="0.45"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span className="-rotate-2 rounded-xl border-2 border-[#1d1a17] bg-[#f2c75c] px-7 py-3.5 font-mono text-lg tracking-[0.15em] text-[#1d1a17] shadow-[4px_4px_0_#1d1a17] transition duration-150 group-hover:-translate-y-0.5 group-hover:rotate-0 group-hover:shadow-[6px_6px_0_#1d1a17] group-focus-visible:ring-4 group-focus-visible:ring-teal-500/50 group-active:translate-y-0.5 group-active:shadow-[2px_2px_0_#1d1a17] sm:text-xl dark:border-[#f4f1ea] dark:shadow-[4px_4px_0_#f4f1ea] dark:group-hover:shadow-[6px_6px_0_#f4f1ea] dark:group-active:shadow-[2px_2px_0_#f4f1ea]">
        open your {YEAR} &rarr;
      </span>
    </a>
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
