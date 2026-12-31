import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { HappyViewBrowserClient } from "@happyview/oauth-client-browser";

import { HandleNotFoundError, withHandleFallback } from "../src/lib/handle.ts";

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

const lookup = (
  resolve: (handle: string) => Promise<string | null>,
  handle = "alice.test",
  alsoKnownAs: string[] | undefined = ["at://alice.test"],
) =>
  withHandleFallback(
    {
      handleResolver: { resolve },
      didResolver: { resolve: async () => ({ alsoKnownAs }) },
    },
    HAPPYVIEW,
  ).handleResolver.resolve(handle);

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

test("uses the browser's answer when it has one", async () => {
  const hosts = services();
  assert.equal(await lookup(async () => DID), DID);
  assert.deepEqual(hosts, []);
});

test("asks HappyView when the browser can't read the handle", async () => {
  const hosts = services(Response.json({ did: DID }));
  assert.equal(await lookup(blocked), DID);
  assert.deepEqual(hosts, ["happyview.example"]);
});

test("stops waiting for a browser lookup that never finishes", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  services(Response.json({ did: DID }));
  const result = lookup(() => new Promise(() => {}));
  mock.timers.tick(5_000);
  assert.equal(await result, DID);
});

test("asks Slingshot when the browser lookup throws and HappyView is down", async () => {
  const hosts = services(new TypeError("offline"), Response.json({ did: DID }));
  const throws = async () => {
    throw new Error("DNS lookup failed");
  };
  assert.equal(await lookup(throws), DID);
  assert.deepEqual(hosts, ["happyview.example", "slingshot.microcosm.blue"]);
});

test("asks Slingshot when HappyView's answer isn't an account DID", async () => {
  for (const did of ["did:", "did:plc:short", "alice.test", 1, undefined]) {
    services(Response.json({ did }), Response.json({ did: DID }));
    assert.equal(await lookup(blocked), DID);
    mock.restoreAll();
  }
});

test("reports a missing handle even though Slingshot answers those with a 500", async () => {
  services(
    Response.json({ error: "InvalidRequest" }, { status: 400 }),
    Response.json({ error: "Failed" }, { status: 500 }),
  );
  await assert.rejects(lookup(blocked, "not a handle"), HandleNotFoundError);
});

test("matches handles in any case", async () => {
  services(Response.json({ did: DID }));
  assert.equal(await lookup(blocked, "Alice.Test"), DID);
});

test("ignores an account that doesn't claim the handle", async () => {
  for (const names of [[], ["at://mallory.test"], ["https://alice.test"]]) {
    const hosts = services(
      Response.json({ did: DID }),
      Response.json({ did: DID }),
    );
    await assert.rejects(
      lookup(blocked, "alice.test", names),
      HandleNotFoundError,
    );
    assert.equal(hosts.length, 2);
    mock.restoreAll();
  }
});

test("doesn't call a handle missing because of a proxy's 404 page", async () => {
  for (const page of [
    new Response("<h1>Not Found</h1>", { status: 404 }),
    Response.json({ message: "Application not found" }, { status: 404 }),
    Response.json(null, { status: 404 }),
  ]) {
    services(page, Response.json({ error: "Failed" }, { status: 500 }));
    await assert.rejects(lookup(blocked), /slingshot.microcosm.blue: 500/);
    mock.restoreAll();
  }
});

test("doesn't call a handle missing when no service could answer", async () => {
  services(
    new Response("bad gateway", { status: 502 }),
    new TypeError("offline"),
  );
  await assert.rejects(lookup(blocked), TypeError);
});

test("the OAuth client signs in through the fallback, looking up once", async () => {
  const urls: string[] = [];
  mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    urls.push(url.host);
    if (url.host === "dns.google") return Response.json({ Status: 3 });
    if (url.host === "happyview.example") return Response.json({ did: DID });
    if (url.host === "plc.directory")
      return new Response(
        JSON.stringify({
          "@context": ["https://www.w3.org/ns/did/v1"],
          id: DID,
          alsoKnownAs: ["at://alice.test"],
          service: [
            {
              id: "#atproto_pds",
              type: "AtprotoPersonalDataServer",
              serviceEndpoint: "https://pds.example",
            },
          ],
        }),
        { headers: { "content-type": "application/did+ld+json" } },
      );
    if (url.host === "pds.example") throw new Error("reached the PDS");
    throw new TypeError("Failed to fetch");
  });
  const client = withHandleFallback(
    new HappyViewBrowserClient({
      instanceUrl: HAPPYVIEW,
      clientKey: "hvc_test",
      clientId: "https://teal.example/client.json",
      redirectUri: "https://teal.example/oauth/callback",
    }),
    HAPPYVIEW,
  );
  await assert.rejects(client.prepareLogin("alice.test"), /reached the PDS/);
  assert.equal(urls.filter((host) => host === "dns.google").length, 1);
  assert.equal(urls.filter((host) => host === "happyview.example").length, 1);
});
