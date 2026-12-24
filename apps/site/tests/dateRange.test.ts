import assert from "node:assert/strict";
import { test } from "node:test";

import {
  dateRangeError,
  dateRangeOf,
  daysOfBucket,
  daysOfPreset,
  formatBucket,
  formatDateRange,
  playTimesOf,
} from "../src/lib/dateRange.ts";

function inZone(zone: string, run: () => void) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}

const day = (date: string) => playTimesOf({ from: date, to: date });

test("covers both days in full, in the local time zone", () => {
  inZone("Asia/Tokyo", () =>
    assert.deepEqual(playTimesOf({ from: "2026-05-01", to: "2026-05-03" }), {
      since: "2026-04-30T15:00:00Z",
      until: "2026-05-03T15:00:00Z",
    }),
  );
});

test("days that change the clocks are 23 or 25 hours long", () => {
  inZone("America/New_York", () => {
    assert.deepEqual(day("2026-03-08"), {
      since: "2026-03-08T05:00:00Z",
      until: "2026-03-09T04:00:00Z",
    });
    assert.deepEqual(day("2026-11-01"), {
      since: "2026-11-01T04:00:00Z",
      until: "2026-11-02T05:00:00Z",
    });
  });
});

test("a day whose midnight is skipped starts when the clocks land", () => {
  // Santiago goes from 23:59:59 on the 5th to 01:00 on the 6th.
  inZone("America/Santiago", () =>
    assert.deepEqual(day("2026-09-06"), {
      since: "2026-09-06T04:00:00Z",
      until: "2026-09-07T03:00:00Z",
    }),
  );
});

test("either end can be open", () => {
  inZone("UTC", () => {
    assert.deepEqual(playTimesOf({ from: "2026-12-31" }), {
      since: "2026-12-31T00:00:00Z",
      until: undefined,
    });
    assert.deepEqual(playTimesOf({ to: "2026-12-31" }), {
      since: undefined,
      until: "2027-01-01T00:00:00Z",
    });
  });
});

test("keeps bad dates from the URL so they can be explained", () => {
  assert.deepEqual(dateRangeOf({ from: "" }), {});
  // The router parses values that look like JSON, such as ?from=null.
  for (const from of [
    "banana",
    "2026-02-30",
    "2026-5-1",
    "1999-12-31",
    2026,
    null,
    [],
  ]) {
    const range = dateRangeOf({ from });
    assert.match(dateRangeError(range) ?? "", /isn't a date/);
  }
  assert.match(
    dateRangeError({ from: "2026-05-02", to: "2026-05-01" }) ?? "",
    /after/,
  );
  assert.equal(
    dateRangeError({ from: "2024-02-29", to: "2024-02-29" }),
    undefined,
  );
});

test("presets count back from today, which they include", () => {
  const now = new Date(2026, 11, 23, 23, 30);
  assert.deepEqual(daysOfPreset("7d", now), {
    from: "2026-12-17",
    to: "2026-12-23",
  });
  assert.deepEqual(daysOfPreset("365d", now), {
    from: "2025-12-24",
    to: "2026-12-23",
  });
  assert.deepEqual(daysOfPreset("all", now), {});
});

test("a bar covers its days within the range it's in", () => {
  const range = { from: "2026-06-26", to: "2026-12-23" };
  assert.deepEqual(daysOfBucket("2026-06", range), {
    from: "2026-06-26",
    to: "2026-06-30",
  });
  assert.deepEqual(daysOfBucket("2026-12", range), {
    from: "2026-12-01",
    to: "2026-12-23",
  });
  assert.deepEqual(daysOfBucket("2024-02", {}), {
    from: "2024-02-01",
    to: "2024-02-29",
  });
  assert.deepEqual(daysOfBucket("2025", {}), {
    from: "2025-01-01",
    to: "2025-12-31",
  });
});

test("names ranges and bars", () => {
  const named = (from?: string, to?: string) => formatDateRange({ from, to });
  assert.equal(named("2026-05-01", "2026-05-03"), "May 1 to May 3, 2026");
  assert.equal(named("2026-05-01", "2026-05-31"), "May 2026");
  assert.equal(named("2026-01-01", "2026-12-31"), "2026");
  assert.equal(named("2026-05-01", "2026-05-01"), "May 1, 2026");
  assert.equal(
    named("2025-12-24", "2026-05-01"),
    "Dec 24, 2025 to May 1, 2026",
  );
  assert.equal(named("2026-05-01"), "Since May 1, 2026");
  assert.equal(named(undefined, "2026-05-01"), "Until May 1, 2026");
  assert.deepEqual(
    ["2026", "2026-05", "2026-05-01", "2026-05-01T00", "2026-05-01T14"].map(
      formatBucket,
    ),
    ["2026", "May 2026", "May 1", "12 AM", "2 PM"],
  );
});
