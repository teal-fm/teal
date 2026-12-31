import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { loginIdentifier } from "../src/lib/handle.ts";

const HAPPYVIEW = "https://happyview.example";
const DID = "did:plc:af4exn34krkjucbf5ccian5y";
const blocked = async () => null;

/** Answers each service in turn and records which hosts were asked. */
function services(...answers: (Response | Error)[]) {
  const hosts: string[] = [];
  mock.method(globalThis, "fetch", async (url: URL) => {
    hosts.push(url.host);
    const answer = answers.shift();
    if (!answer || answer instanceof Error)
      throw answer ?? new Error("unexpected request");
    return answer;
  });
  return hosts;
}

afterEach(() => mock.restoreAll());

test("keeps a handle the browser can resolve, and any DID", async () => {
  const hosts = services();
  assert.equal(
    await loginIdentifier("alice.test", async () => DID, HAPPYVIEW),
    "alice.test",
  );
  assert.equal(await loginIdentifier(DID, blocked, HAPPYVIEW), DID);
  assert.deepEqual(hosts, []);
});

test("asks HappyView when the browser can't read the handle", async () => {
  const hosts = services(Response.json({ did: DID }));
  assert.equal(await loginIdentifier("alice.test", blocked, HAPPYVIEW), DID);
  assert.deepEqual(hosts, ["happyview.example"]);
});

test("asks Slingshot when the browser lookup throws and HappyView is down", async () => {
  const hosts = services(new TypeError("offline"), Response.json({ did: DID }));
  const throws = async () => {
    throw new Error("DNS lookup failed");
  };
  assert.equal(await loginIdentifier("alice.test", throws, HAPPYVIEW), DID);
  assert.deepEqual(hosts, ["happyview.example", "slingshot.microcosm.blue"]);
});

test("reports a missing handle even though Slingshot answers those with a 500", async () => {
  services(
    Response.json({ error: "InvalidRequest" }, { status: 400 }),
    Response.json({ error: "Failed" }, { status: 500 }),
  );
  assert.equal(
    await loginIdentifier("nobody.test", blocked, HAPPYVIEW),
    undefined,
  );
});

test("throws when no service could answer", async () => {
  services(
    new Response("bad gateway", { status: 502 }),
    new TypeError("offline"),
  );
  await assert.rejects(loginIdentifier("alice.test", blocked, HAPPYVIEW));
});
