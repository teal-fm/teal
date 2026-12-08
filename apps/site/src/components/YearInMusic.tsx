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
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (pathname === "/") return null;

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

/** The home page's call to action, under the tagline. */
export function YearInMusicCallout() {
  return (
    <a href={`${SITE}/`} className="group relative mt-2 inline-flex max-w-full">
      <span
        aria-hidden
        className="bg-linear-to-r absolute -inset-1 rounded-full from-teal-400 via-cyan-400 to-fuchsia-400 opacity-60 blur-lg transition duration-500 group-hover:opacity-100"
      />
      <span className="bg-linear-to-r relative inline-flex items-center gap-2 rounded-full from-teal-500 via-cyan-600 to-fuchsia-600 py-2 pl-2 pr-4 text-base font-semibold text-white shadow-lg ring-1 ring-white/20 transition-transform duration-300 group-hover:scale-[1.03] sm:gap-3 sm:pr-5 sm:text-lg">
        <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/20 px-2.5 py-1 text-xs font-bold uppercase tracking-wider">
          <Sparkles aria-hidden className="hidden size-3.5 sm:block" />
          Out now
        </span>
        <span className="text-left leading-tight">
          Your {YEAR} Year in Music
        </span>
        <ArrowRight
          aria-hidden
          className="size-5 shrink-0 transition-transform group-hover:translate-x-1"
        />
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
