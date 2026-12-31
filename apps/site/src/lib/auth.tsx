import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  HappyViewBrowserClient,
  HappyViewSession,
} from "@happyview/oauth-client-browser";
import { useRouter } from "@tanstack/react-router";

import { getAuthConfig, getExportPds, getProfilesFor } from "./api";
import {
  downloadArchive,
  downloadPlays,
  exportPlays,
  type ArchiveProgress,
  type ExportPage,
} from "./exportPlays";
import { loginIdentifier } from "./handle";
import { isLoopback, oauthClient, SCOPES } from "./oauth";
import type { Profile } from "./types";

/**
 * Sign-in runs in the browser against HappyView's public API client: the
 * OAuth session (a DPoP key and tokens) lives in this browser's storage, and
 * writes go to HappyView procedures, which write to the person's PDS.
 */
type Auth =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "signed-out" }
  | { status: "signed-in"; did: string; profile?: Profile };

type ExportProgress = ArchiveProgress | "failed" | "index-failed";

interface AuthContext {
  auth: Auth;
  /** Why the last sign-in failed, if it did. */
  error?: string;
  signIn: (handle: string) => Promise<void>;
  signOut: () => Promise<void>;
  exportProgress: ExportProgress | undefined;
  cancelExport: () => void;
  startExport: (source?: "repo" | "index") => Promise<void>;
  /** Calls one of the site's HappyView procedures as the signed-in person. */
  call: <T>(nsid: string, input: unknown, signal?: AbortSignal) => Promise<T>;
}

const Context = createContext<AuthContext | undefined>(undefined);

/** Locally, loopback OAuth redirects to 127.0.0.1, whose storage localhost can't see. */
const HANDOFF = "#signin=";

/**
 * The query the page loaded with, read before the router hydrates. It holds
 * the OAuth response after a sign-in: at /oauth/callback, or at / locally.
 */
const LANDING_SEARCH =
  typeof window === "undefined" ? "" : window.location.search;

function callbackSearch() {
  const params = new URLSearchParams(LANDING_SEARCH);
  const isCallback =
    params.has("state") && (params.has("code") || params.has("error"));

  return isCallback ? LANDING_SEARCH : undefined;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [auth, setAuth] = useState<Auth>({ status: "loading" });
  const [error, setError] = useState<string>();
  const [exportProgress, setExportProgress] = useState<ExportProgress>();
  const exporting = useRef<AbortController | undefined>(undefined);
  const client = useRef<HappyViewBrowserClient | undefined>(undefined);
  const instanceUrl = useRef("");
  const session = useRef<HappyViewSession | undefined>(undefined);

  const signedIn = (next: HappyViewSession) => {
    session.current = next;
    setAuth({ status: "signed-in", did: next.did });
    getProfilesFor({ data: { dids: [next.did] } })
      .then((profiles) =>
        setAuth((current) =>
          current.status === "signed-in" && current.did === next.did
            ? { ...current, profile: profiles[next.did] }
            : current,
        ),
      )
      .catch(() => undefined);
  };

  const signIn = async (handle: string) => {
    setError(undefined);
    const identifier = handle.trim().replace(/^@/, "");
    if (!identifier) return;
    const returnTo = `${location.pathname}${location.search}`;

    if (location.hostname === "localhost") {
      location.assign(
        `${location.protocol}//127.0.0.1:${location.port}${returnTo}${HANDOFF}${encodeURIComponent(identifier)}`,
      );
      return;
    }
    const browserClient = client.current;
    if (!browserClient) {
      setError("Sign-in isn't available right now.");
      return;
    }
    try {
      const login = await loginIdentifier(
        identifier,
        (name) => browserClient.handleResolver.resolve(name),
        instanceUrl.current,
      );
      if (!login) {
        setError(
          `Couldn't find ${identifier}. Check the handle and try again.`,
        );
        return;
      }
      await browserClient.signIn(login, { state: returnTo });
    } catch (cause) {
      console.error("sign-in", cause);
      setError("Couldn't start sign-in. Try again in a minute.");
    }
  };

  const cancelExport = () => {
    exporting.current?.abort();
    exporting.current = undefined;
    setExportProgress(undefined);
  };

  const signOut = async () => {
    const current = session.current;
    session.current = undefined;
    cancelExport();
    setAuth({ status: "signed-out" });
    await current?.signOut().catch(() => undefined);
  };

  const call = async <T,>(
    nsid: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<T> => {
    if (!session.current) throw new Error("Sign in first.");
    const response = await session.current.fetchHandler(`/xrpc/${nsid}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    const body = (await response.json().catch(() => undefined)) as
      | (T & { error?: string; message?: string })
      | undefined;
    if (!response.ok || !body || body.error) {
      if (response.status === 401) await signOut();
      throw new Error(
        body?.message ?? "That didn't go through. Try again in a minute.",
      );
    }

    return body;
  };

  // Keep the download going across page changes, but stop on sign-out.
  const startExport = async (source: "repo" | "index" = "repo") => {
    const current = session.current;
    if (!current || exporting.current) return;
    const controller = new AbortController();
    exporting.current = controller;
    const { signal } = controller;
    setExportProgress(source === "repo" ? { bytes: 0 } : { count: 0 });
    try {
      const file =
        source === "repo"
          ? await downloadArchive(
              current.did,
              await getExportPds({ data: current.did }),
              signal,
              setExportProgress,
            )
          : await exportPlays(
              current.did,
              async (cursor) => {
                const page = await call<ExportPage>(
                  "fm.teal.site.exportPlays",
                  { cursor },
                );
                signal.throwIfAborted();
                return page;
              },
              (count) => setExportProgress({ count }),
            );
      signal.throwIfAborted();
      downloadPlays(file);
      setExportProgress(undefined);
    } catch {
      if (!signal.aborted) {
        setExportProgress(source === "repo" ? "failed" : "index-failed");
      }
    } finally {
      if (exporting.current === controller) exporting.current = undefined;
    }
  };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const config = await getAuthConfig().catch(() => undefined);
      if (!config) {
        if (!cancelled) setAuth({ status: "unavailable" });
        return;
      }
      const { HappyViewBrowserClient } = await import(
        "@happyview/oauth-client-browser"
      );
      if (cancelled) return;
      instanceUrl.current = config.instanceUrl;
      client.current = new HappyViewBrowserClient({
        ...config,
        ...oauthClient(location),
        scopes: SCOPES,
      });

      const callback = callbackSearch();
      try {
        const result = callback
          ? await client.current.initCallback(callback)
          : await client.current.initRestore();
        if (cancelled) return;
        if (result?.session) signedIn(result.session);
        else setAuth({ status: "signed-out" });
        if (callback) {
          const state =
            result && "state" in result ? String(result.state ?? "") : "";
          router.history.replace(state.startsWith("/") ? state : "/");
        }
      } catch (cause) {
        console.error("sign-in callback", cause);
        if (cancelled) return;
        setAuth({ status: "signed-out" });
        setError("Sign-in didn't finish. Try again.");
        if (callback) router.history.replace("/");
      }

      if (location.hash.startsWith(HANDOFF) && isLoopback(location)) {
        const handle = decodeURIComponent(location.hash.slice(HANDOFF.length));
        history.replaceState(null, "", location.pathname + location.search);
        await signIn(handle);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Runs once per page load; signIn only reads refs and location.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Context.Provider
      value={{
        auth,
        error,
        signIn,
        signOut,
        call,
        exportProgress,
        startExport,
        cancelExport,
      }}
    >
      {children}
    </Context.Provider>
  );
}

export function useAuth() {
  const context = useContext(Context);
  if (!context) throw new Error("useAuth needs an AuthProvider");

  return context;
}

/** True when the signed-in person wrote this play. */
export function useOwns(did: string) {
  const { auth } = useAuth();

  return auth.status === "signed-in" && auth.did === did;
}
