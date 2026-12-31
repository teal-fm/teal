const SLINGSHOT = "https://slingshot.microcosm.blue";
const TIMEOUT_MS = 8_000;

/** Undefined when the service says the handle doesn't exist; throws when it can't tell. */
async function askService(
  service: string,
  handle: string,
): Promise<string | undefined> {
  const url = new URL("/xrpc/com.atproto.identity.resolveHandle", service);
  url.searchParams.set("handle", handle);
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 400 || response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${url.host}: ${response.status}`);
  const { did } = (await response.json()) as { did?: unknown };
  if (typeof did !== "string" || !did.startsWith("did:"))
    throw new Error(`${url.host}: no DID in the response`);

  return did;
}

/**
 * What to sign in with for a handle: the handle itself when the browser can
 * resolve it, or else its DID from HappyView or Slingshot. Some hosts serve
 * /.well-known/atproto-did without letting other sites read it, so those
 * handles only resolve from a server. Undefined when the handle doesn't exist.
 */
export async function loginIdentifier(
  identifier: string,
  resolveInBrowser: (handle: string) => Promise<string | null>,
  instanceUrl: string,
): Promise<string | undefined> {
  if (identifier.startsWith("did:")) return identifier;
  if (await resolveInBrowser(identifier).catch(() => null)) return identifier;

  let notFound = false;
  let failure: unknown;
  for (const service of [instanceUrl, SLINGSHOT]) {
    try {
      const did = await askService(service, identifier);
      if (did) return did;
      notFound = true;
    } catch (cause) {
      failure = cause;
    }
  }
  if (!notFound) throw failure;

  return undefined;
}
