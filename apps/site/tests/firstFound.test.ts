import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { firstFound } from "../src/lib/firstFound.ts";

const PATIENCE = 40;

/** A lookup that settles after `ms`, counting how often it runs. */
function lookup(result: string | Error | undefined, ms = 0) {
  const run = async () => {
    run.calls += 1;
    await sleep(ms);
    if (result instanceof Error) throw result;

    return result;
  };
  run.calls = 0;

  return run;
}

test("a preferred find never runs the fallback", async () => {
  const fallback = lookup("alpha");
  assert.equal(
    await firstFound(lookup("stable"), fallback, PATIENCE),
    "stable",
  );
  await sleep(PATIENCE * 2);
  assert.equal(fallback.calls, 0);
});

test("the fallback runs once when the preferred lookup is empty or fails", async () => {
  for (const missed of [undefined, new Error("500")]) {
    const fallback = lookup("alpha");
    assert.equal(await firstFound(lookup(missed), fallback, PATIENCE), "alpha");
    assert.equal(fallback.calls, 1);
  }
});

test("nothing anywhere is undefined, unless a lookup failed", async () => {
  const empty = lookup(undefined);
  const failing = lookup(new Error("500"));
  assert.equal(await firstFound(empty, empty, PATIENCE), undefined);
  await assert.rejects(firstFound(failing, empty, PATIENCE), /500/);
  await assert.rejects(firstFound(empty, failing, PATIENCE), /500/);
  await assert.rejects(firstFound(failing, failing, PATIENCE), /500/);
});

test("a slow preferred lookup starts the fallback without waiting", async () => {
  const fallback = lookup("alpha", 100);
  const pending = firstFound(lookup(undefined, 100), fallback, PATIENCE);
  await sleep(PATIENCE + 30);
  assert.equal(fallback.calls, 1);
  assert.equal(await pending, "alpha");
  assert.equal(fallback.calls, 1);
});

test("a slow preferred find still wins over the fallback", async () => {
  for (const other of ["alpha", new Error("500")]) {
    const fallback = lookup(other);
    assert.equal(
      await firstFound(lookup("stable", 100), fallback, PATIENCE),
      "stable",
    );
    assert.equal(fallback.calls, 1);
  }
});
