import { expect, test } from "bun:test";
import { choose, decision, hosts, matches, rank, rewind } from "./watchdog.ts";

const east = { host: hosts[0], latency: 30 };
const east2 = { host: hosts[1], latency: 20 };
const west = { host: hosts[2], latency: 50 };
const backup = { host: hosts[4], latency: 10 };

test("prefer the nearest Bluesky region, then measured connection time", () => {
  expect([west, backup, east, east2].sort(rank)).toEqual([east2, east, west, backup]);
  expect(choose(east.host, [east2, east, west], "recover")).toBe(east2);
  expect(choose(east.host, [west, backup], "recover")).toBe(west);
  expect(choose(east.host, [east, backup], "recover")).toBe(east);
  expect(choose(west.host, [backup], "recover")).toBe(backup);
  expect(choose(west.host, [], "recover")).toBeUndefined();
});

test("wait for stable recovery and avoid switching within a healthy region", () => {
  expect(decision(1, 15, true, false, 2)).toBeUndefined();
  expect(decision(1, 15, true, false, 3)).toBe("prefer");
  expect(choose(west.host, [east, west], "prefer")).toBe(east);
  expect(choose(east.host, [east2, east], "prefer")).toBeUndefined();
  expect(choose(backup.host, [west], "prefer")).toBe(west);
});

test("do not interrupt catch-up or bypass cooldown", () => {
  expect(decision(16, 15, true, false, 4)).toBeUndefined();
  expect(decision(16, 15, false, true, 4)).toBeUndefined();
  expect(decision(1, 15, true, true, 4)).toBeUndefined();
  expect(decision(16, 15, false, false, 0)).toBe("recover");
});

test("rewind behind the last play even if identity events advanced the cursor", () => {
  const now = Date.parse("2026-12-22T23:36Z");
  const newest = Date.parse("2026-12-22T22:46:52Z");
  expect(rewind(newest, now, 1797981016863189)).toBe(Date.parse("2026-12-22T22:41:52Z") * 1000);
  expect(rewind(newest, now, 1000)).toBe(1000);
  expect(rewind(now + 60000, now, now * 1000)).toBe((now - 300000) * 1000);
});

test("require a Teal creation in the requested window, including on replay", () => {
  const commit = { operation: "create", collection: "fm.teal.feed.play", record: { trackName: "Test" } };
  const event = { kind: "commit", time_us: 1500, commit };
  const valid = (changes: object) => matches(JSON.stringify({ ...event, ...changes }), 1, 2);
  expect(valid({})).toBe(true);
  expect(valid({ kind: "identity" })).toBe(false);
  expect(valid({ time_us: 1000 })).toBe(false);
  expect(valid({ time_us: 3000 })).toBe(false);
  expect(valid({ commit: { ...commit, operation: "delete" } })).toBe(false);
  expect(valid({ commit: { ...commit, collection: "app.bsky.feed.post" } })).toBe(false);
});
