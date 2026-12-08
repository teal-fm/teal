import { ArrowRight, Sparkles } from "lucide-react";

import { useOwns } from "~/lib/auth";

const SITE = "https://yearinmusic.teal.fm";
const YEAR = 2026;

/** The site-wide note that this year's Year in Music is live. */
export function YearInMusicBanner() {
  return (
    <a
      href={`${SITE}/`}
      className="group flex items-center justify-center gap-2 bg-teal-700 px-4 py-2 text-center text-sm font-medium text-white transition-colors hover:bg-teal-800 dark:bg-teal-900 dark:hover:bg-teal-800"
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
