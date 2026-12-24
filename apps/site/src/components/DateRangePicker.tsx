import { useEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";

import {
  dateRangeError,
  daysOfPreset,
  FIRST_DAY,
  formatDateRange,
  LAST_DAY,
  PRESETS,
  type DateRange,
  type Preset,
} from "~/lib/dateRange";

const field =
  "mt-1.5 block w-full rounded-lg border border-neutral-400/30 bg-white/70 px-3 py-2 text-base font-normal normal-case tracking-normal text-neutral-900 outline-none transition focus:border-teal-500 focus:ring-4 focus:ring-teal-500/20 sm:text-sm dark:bg-gray-950/60 dark:text-white dark:scheme-dark";
const fieldLabel =
  "block text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-teal-100/60";

function Choices({
  preset,
  days,
  onPreset,
  onDays,
  onCancel,
}: {
  preset?: Preset;
  days: DateRange;
  onPreset: (preset: Preset) => void;
  onDays: (range: DateRange) => void;
  onCancel: () => void;
}) {
  const [from, setFrom] = useState(days.from ?? "");
  const [to, setTo] = useState(days.to ?? "");
  const [error, setError] = useState<string>();
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => first.current?.focus(), []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const range = { from: from || undefined, to: to || undefined };
    const problem = dateRangeError(range);
    if (problem) setError(problem);
    else if (from || to) onDays(range);
    else onPreset("all");
  }

  return (
    <>
      <div className="grid grid-flow-col grid-cols-2 grid-rows-3 gap-1">
        {PRESETS.map(({ id, label }, i) => (
          <button
            key={id}
            ref={id === preset || (!preset && i === 0) ? first : undefined}
            type="button"
            aria-pressed={id === preset}
            onClick={() => onPreset(id)}
            className="rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-teal-500/10 aria-pressed:font-semibold aria-pressed:text-teal-700 dark:aria-pressed:text-teal-300"
          >
            {label}
          </button>
        ))}
      </div>
      <form
        onSubmit={submit}
        className="mt-3 flex flex-col gap-4 border-t border-neutral-400/20 px-3 pt-4"
      >
        <label className={fieldLabel}>
          From
          <input
            type="date"
            min={FIRST_DAY}
            max={LAST_DAY}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            className={field}
          />
        </label>
        <label className={fieldLabel}>
          To
          <input
            type="date"
            min={FIRST_DAY}
            max={LAST_DAY}
            value={to}
            onChange={(event) => setTo(event.target.value)}
            className={field}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-full px-4 py-2 text-sm font-medium text-neutral-600 transition hover:bg-neutral-500/10 dark:text-teal-100/70"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-full bg-teal-700 px-5 py-2 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            Apply
          </button>
        </div>
      </form>
    </>
  );
}

/** Names the current range, and opens a choice of presets or any two days. */
export function DateRangePicker({
  preset,
  range,
  onPreset,
  onDays,
}: {
  /** Set when the range is a preset rather than fixed days. */
  preset?: Preset;
  range: DateRange;
  onPreset: (preset: Preset) => void;
  onDays: (range: DateRange) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);

    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        if (open && event.key === "Escape") close();
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 rounded-full border border-teal-500/30 bg-teal-500/10 px-3.5 py-1.5 text-left text-sm font-semibold text-teal-800 transition-colors hover:bg-teal-500/20 dark:text-teal-200"
      >
        <CalendarDays aria-hidden className="size-4 shrink-0" />
        <span>
          <span className="sr-only">Date range: </span>
          {preset
            ? PRESETS.find(({ id }) => id === preset)?.label
            : dateRangeError(range)
              ? "Pick dates"
              : formatDateRange(range)}
        </span>
        <ChevronDown
          aria-hidden
          className={`size-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Choose a date range"
          className="absolute right-0 top-full z-20 mt-3 w-[min(21rem,calc(100vw-4rem))] rounded-2xl border border-neutral-400/30 bg-white p-3 pb-4 shadow-xl dark:bg-gray-900"
        >
          <span
            aria-hidden
            className="absolute -top-[7px] right-8 size-3 rotate-45 border-l border-t border-neutral-400/30 bg-white dark:bg-gray-900"
          />
          <Choices
            preset={preset}
            days={preset ? daysOfPreset(preset) : range}
            onPreset={(id) => {
              close();
              onPreset(id);
            }}
            onDays={(days) => {
              close();
              onDays(days);
            }}
            onCancel={close}
          />
        </div>
      )}
    </div>
  );
}
