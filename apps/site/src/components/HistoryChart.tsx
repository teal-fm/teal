import { Link } from "@tanstack/react-router";

import { daysOfBucket, formatBucket, type DateRange } from "~/lib/dateRange";
import { count, plural, ticksFor } from "~/lib/format";
import type { ActorHistory } from "~/lib/types";

/**
 * Listens over time as horizontal bars, oldest at the top. Each bar ends in its
 * count, and links to just that year, month or day.
 */
export function HistoryChart({
  history: { buckets, unit },
  range,
}: {
  history: ActorHistory;
  range: DateRange;
}) {
  const max = Math.max(1, ...buckets.map(({ plays }) => plays));
  const at = (plays: number) => `${(plays / max) * 100}%`;
  // A year of months gets thick bars; a month of days has to fit on a screen.
  const dense = buckets.length > 14;
  const row = `group grid grid-cols-[4.25rem_1fr] items-center gap-2 rounded text-xs ${dense ? "h-5" : "h-8"}`;

  return (
    <>
      {/* The right margin leaves room for the longest bar's count. */}
      <div className="relative">
        <div
          aria-hidden
          className="absolute inset-y-0 bottom-6 left-[4.75rem] right-14"
        >
          {ticksFor(max).map((tick) => (
            <div
              key={tick}
              style={{ left: at(tick) }}
              className={`absolute inset-y-0 border-l border-neutral-400/40 ${tick ? "border-dashed" : ""}`}
            >
              <span className="absolute top-full -translate-x-1/2 pt-1.5 text-xs tabular-nums text-neutral-500 dark:text-teal-100/50">
                {count(tick)}
              </span>
            </div>
          ))}
        </div>
        <ol aria-label={`Listens per ${unit}`} className="relative pb-6">
          {buckets.map(({ start, plays }) => {
            const label = formatBucket(start);
            const bar = (
              <>
                <span className="text-right text-neutral-600 group-hover:text-inherit dark:text-teal-100/70">
                  {label}
                </span>
                <span aria-hidden className="relative mr-14 block h-full">
                  <span
                    style={{ width: at(plays) }}
                    className={`absolute left-0 top-1/2 -translate-y-1/2 rounded-r bg-teal-500/60 transition-colors group-hover:bg-teal-600 group-focus-visible:bg-teal-600 dark:bg-teal-400/60 dark:group-hover:bg-teal-300 dark:group-focus-visible:bg-teal-300 ${dense ? "h-3.5" : "h-6"}`}
                  />
                  <span
                    style={{ left: at(plays) }}
                    className={`absolute top-1/2 -translate-y-1/2 pl-1.5 tabular-nums ${plays ? "" : "text-neutral-500 dark:text-teal-100/40"}`}
                  >
                    {count(plays)}
                  </span>
                </span>
                <span className="sr-only">: {plural(plays, "listen")}</span>
              </>
            );

            return (
              <li key={start}>
                {plays > 0 && unit !== "hour" ? (
                  <Link
                    to="."
                    search={(prev: Record<string, unknown>) => ({
                      ...prev,
                      range: undefined,
                      ...daysOfBucket(start, range),
                    })}
                    resetScroll={false}
                    className={row}
                  >
                    {bar}
                  </Link>
                ) : (
                  <div className={row}>{bar}</div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <p
        aria-hidden
        className="mt-1 text-center text-xs font-medium text-neutral-500 dark:text-teal-100/50"
      >
        Listens
      </p>
    </>
  );
}
