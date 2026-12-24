/**
 * The from and to days in a library's URL, as YYYY-MM-DD. Whatever the URL
 * says is kept as it is, so a bad date gets explained rather than dropped,
 * which would show every listen as if they were in range.
 */
export interface DateRange {
  from?: string;
  to?: string;
}

/** The years HappyView accepts play times from. */
export const FIRST_DAY = "2000-01-01";
export const LAST_DAY = "2100-12-31";

/** Text from a URL's search, which the router reads as JSON: ?album=1989 is a number. */
export const searchText = (value: unknown) =>
  value === undefined || value === ""
    ? undefined
    : typeof value === "string"
      ? value
      : JSON.stringify(value);

export function dateRangeOf(search: Record<string, unknown>): DateRange {
  const from = searchText(search.from);
  const to = searchText(search.to);

  return { ...(from && { from }), ...(to && { to }) };
}

function isDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00Z`);

  // February 31st parses as a day in March in some engines.
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(day) &&
    day >= FIRST_DAY &&
    day <= LAST_DAY
  );
}

/** Why a range can't be used; undefined when it can. The same in every time zone. */
export function dateRangeError({ from, to }: DateRange) {
  if ((from && !isDay(from)) || (to && !isDay(to)))
    return "That isn't a date we can look up. Pick days from 2000 to 2100.";
  if (from && to && from > to) return "The from date is after the to date.";

  return undefined;
}

/** When a day starts where the code runs, as UTC. Days there can be 23 or 25 hours long. */
function startOf(day: string, daysLater = 0) {
  const [year, month, date] = day.split("-").map(Number);

  return new Date(year, month - 1, date + daysLater)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
}

/**
 * A valid range as instants: from the start of the first day until just before
 * the day after the last. Days are the local time zone's, so only call this in
 * the browser: the server doesn't know the visitor's.
 */
export function playTimesOf({ from, to }: DateRange) {
  return {
    since: from && startOf(from),
    until: to && startOf(to, 1),
  };
}

/** Ranges that move with today, by the name they have in the URL. */
export const PRESETS = [
  { id: "7d", label: "Last 7 days", days: 7 },
  { id: "30d", label: "Last 30 days", days: 30 },
  { id: "90d", label: "Last 90 days", days: 90 },
  { id: "180d", label: "Last 180 days", days: 180 },
  { id: "365d", label: "Last 365 days", days: 365 },
  { id: "all", label: "All time", days: undefined },
] as const;

export type Preset = (typeof PRESETS)[number]["id"];

export const DEFAULT_PRESET: Preset = "30d";

export function presetOf(value: unknown): Preset {
  return PRESETS.find(({ id }) => id === value)?.id ?? DEFAULT_PRESET;
}

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** The days a preset covers right now, today included. */
export function daysOfPreset(id: Preset, now = new Date()): DateRange {
  const days = PRESETS.find((preset) => preset.id === id)?.days;
  if (!days) return {};
  const first = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - days + 1,
  );

  return { from: dayOf(first), to: dayOf(now) };
}

const lastDayOfMonth = (month: string) => {
  const [year, index] = month.split("-").map(Number);

  return `${month}-${pad(new Date(Date.UTC(year, index, 0)).getUTCDate())}`;
};

/** The days of a chart's bar (2026, 2026-05 or 2026-05-01) that are within a range. */
export function daysOfBucket(start: string, within: DateRange) {
  const whole =
    start.length === 4
      ? { from: `${start}-01-01`, to: `${start}-12-31` }
      : start.length === 7
        ? { from: `${start}-01`, to: lastDayOfMonth(start) }
        : { from: start, to: start };

  return {
    from: within.from && within.from > whole.from ? within.from : whole.from,
    to: within.to && within.to < whole.to ? within.to : whole.to,
  };
}

/** Always in English, like the rest of the site, so the server and browser agree. */
const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en", {
    ...options,
    timeZone: "UTC",
  });

/** "May 1 to May 3, 2026", or "May 2026" for the whole month; for a valid range. */
export function formatDateRange({ from, to }: DateRange) {
  const full = (day: string) => format(day, { dateStyle: "medium" });
  if (!from) return to ? `Until ${full(to)}` : "All time";
  if (!to) return `Since ${full(from)}`;
  if (from === to) return full(from);
  if (from.slice(0, 4) !== to.slice(0, 4))
    return `${full(from)} to ${full(to)}`;
  if (from.endsWith("-01-01") && to.endsWith("-12-31")) return from.slice(0, 4);
  if (from.endsWith("-01") && to === lastDayOfMonth(from.slice(0, 7)))
    return format(from, { month: "long", year: "numeric" });

  return `${format(from, { month: "short", day: "numeric" })} to ${full(to)}`;
}

/** A chart label for a bar: "2026", "May 2026", "May 1" or "2 PM". */
export function formatBucket(start: string) {
  if (start.length === 4) return start;
  if (start.length === 7)
    return format(`${start}-01`, { month: "short", year: "numeric" });
  if (start.length === 10)
    return format(start, { month: "short", day: "numeric" });
  const hour = Number(start.slice(11));

  return `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
}

/** Old names browsers still report, which Postgres's time zones may not have. */
const RENAMED_ZONES: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

/** The time zone the code runs in, by its current name. */
export function localTimeZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  return RENAMED_ZONES[zone] ?? zone;
}
