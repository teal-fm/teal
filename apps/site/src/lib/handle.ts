const SLINGSHOT = "https://slingshot.microcosm.blue";
const TIMEOUT_MS = 5_000;

/** The DID methods atproto accounts use. */
const ACCOUNT_DID = /^did:(?:plc:[a-z2-7]{24}|web:[a-zA-Z0-9.%-]+)$/;

export class HandleNotFoundError extends Error {
  override name = "HandleNotFoundError";
}

type Resolve = (handle: string) => Promise<string | null>;

interface Resolvers {
  handleResolver: { resolve: Resolve };
  didResolver: {
    resolve: (
      did: `did:plc:${string}` | `did:web:${string}`,
      options?: { signal?: AbortSignal },
    ) => Promise<{ alsoKnownAs?: string[] }>;
  };
}

type AccountDid = Parameters<Resolvers["didResolver"]["resolve"]>[0];

const isAccountDid = (did: unknown): did is AccountDid =>
  typeof did === "string" && ACCOUNT_DID.test(did);

/** Null when the service says the handle doesn't exist; throws when it can't tell. */
async function askService(service: string, handle: string) {
  const url = new URL("/xrpc/com.atproto.identity.resolveHandle", service);
  url.searchParams.set("handle", handle);
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 400 || response.status === 404) {
    // A proxy's own error page says nothing about the handle.
    const body = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    if (body?.error === "InvalidRequest" || body?.error === "HandleNotFound")
      return null;
  }
  if (!response.ok) throw new Error(`${url.host}: ${response.status}`);
  const { did } = (await response.json()) as { did?: unknown };
  if (!isAccountDid(did))
    throw new Error(`${url.host}: no DID in the response`);

  return did;
}

/** The browser's own lookup, or null if it fails or stalls: its DNS request can't be aborted. */
async function inBrowser(resolve: Resolve, handle: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((done) => {
    timer = setTimeout(() => done(null), TIMEOUT_MS);
  });
  try {
    return await Promise.race([resolve(handle).catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Has the OAuth client ask HappyView, then Slingshot, for handles the browser
 * can't resolve. Some hosts serve /.well-known/atproto-did without letting
 * other sites read it, so those handles only resolve from a server. A service's
 * answer only counts if the account's DID document claims the handle too.
 */
export function withHandleFallback<T extends Resolvers>(
  client: T,
  instanceUrl: string,
): T {
  const browser = client.handleResolver;

  const resolve: Resolve = async (handle) => {
    const local = await inBrowser((name) => browser.resolve(name), handle);
    if (local) return local;

    let notFound = false;
    let failure: unknown;
    for (const service of [instanceUrl, SLINGSHOT]) {
      try {
        const did = await askService(service, handle);
        if (did) {
          const { alsoKnownAs } = await client.didResolver.resolve(did, {
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          const claim = `at://${handle.toLowerCase()}`;
          if (alsoKnownAs?.some((name) => name.toLowerCase() === claim))
            return did;
        }
        notFound = true;
      } catch (cause) {
        failure = cause;
      }
    }
    throw notFound ? new HandleNotFoundError(handle) : failure;
  };

  return Object.assign(client, { handleResolver: { resolve } });
}
