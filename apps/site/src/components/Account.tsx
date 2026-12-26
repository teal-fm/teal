import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import {
  ChartNoAxesColumn,
  CirclePlus,
  CopyCheck,
  Download,
  LoaderCircle,
  LogIn,
  LogOut,
  UserRound,
  X,
} from "lucide-react";

import { useAuth } from "~/lib/auth";
import type { ArchiveProgress } from "~/lib/exportPlays";
import { displayName, plural, profilePath } from "~/lib/format";
import { Avatar } from "./Avatar";

const menu =
  "absolute right-0 top-full z-30 mt-2 w-72 rounded-2xl border border-neutral-400/20 bg-white/95 p-2 text-left shadow-xl backdrop-blur-xl dark:bg-gray-900/95";
const item =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm hover:bg-teal-500/10";

function progressLabel(progress: ArchiveProgress) {
  if ("bytes" in progress) {
    return progress.bytes
      ? `Fetching data · ${Math.floor(progress.bytes / 1_000_000)} MB`
      : "Fetching account data…";
  }
  return progress.count
    ? `Preparing ${plural(progress.count, "listen")}…`
    : "Preparing download…";
}

/** Asks for a handle, then leaves for that account's server to sign in. */
export function SignInForm({
  className,
  children,
}: {
  className?: string;
  /** What signing in is for. */
  children: ReactNode;
}) {
  const { error, signIn } = useAuth();
  const id = useId();
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await signIn(handle);
    // signIn redirects away on success; anything else is an error to show.
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        Your handle
      </label>
      <p className="mb-3 text-xs text-neutral-600 dark:text-teal-100/60">
        {children}
      </p>
      <input
        id={id}
        autoFocus
        required
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="alice.bsky.social"
        value={handle}
        onChange={(event) => setHandle(event.target.value)}
        className="w-full rounded-full border border-teal-500/30 bg-white/70 px-4 py-2 text-sm outline-none transition placeholder:text-neutral-500 focus:border-teal-500 focus:ring-4 focus:ring-teal-500/20 dark:bg-gray-950/60 dark:placeholder:text-teal-100/40"
      />
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="mt-3 w-full rounded-full bg-teal-600 py-2 text-sm font-medium text-white transition hover:bg-teal-700 disabled:opacity-60"
      >
        {busy ? "Taking you to your server…" : "Continue"}
      </button>
    </form>
  );
}

/** Sign in, or the signed-in person's menu. Hidden when sign-in isn't set up. */
export function Account({
  signInBelow = false,
}: {
  /** The page has its own SignInForm, which shows why a sign-in failed. */
  signInBelow?: boolean;
}) {
  const {
    auth,
    error,
    signOut,
    exportProgress,
    startExport,
    cancelExport,
  } = useAuth();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // A failed callback lands back here with an error, so show it.
  useEffect(() => {
    if (error && !signInBelow) setOpen(true);
  }, [error, signInBelow]);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Escape") return;
      if (
        event instanceof PointerEvent &&
        root.current?.contains(event.target as Node)
      )
        return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);

    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  if (auth.status === "loading" || auth.status === "unavailable") return null;

  if (auth.status === "signed-out") {
    return (
      <div ref={root} className="relative">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-white/50 px-3.5 py-1.5 text-sm font-medium text-teal-800 backdrop-blur transition hover:bg-teal-500/10 dark:bg-gray-900/50 dark:text-teal-200"
        >
          <LogIn aria-hidden className="size-4" />
          Sign in
        </button>
        {open && (
          <SignInForm className={`${menu} p-4`}>
            Sign in to add, edit, delete, or download your listens.
          </SignInForm>
        )}
      </div>
    );
  }

  const { did, profile } = auth;

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Account: ${displayName(profile, did)}`}
        onClick={() => setOpen(!open)}
        className="rounded-full ring-teal-500/40 transition hover:ring-4"
      >
        <Avatar profile={profile} size={34} />
      </button>
      {open && (
        <div className={menu}>
          <p className="truncate px-3 pb-2 pt-1 text-sm text-neutral-600 dark:text-teal-100/60">
            Signed in as{" "}
            <span className="font-medium text-neutral-900 dark:text-white">
              {profile?.handle ?? did}
            </span>
          </p>
          <Link
            to="/profile/$handle"
            params={{ handle: profilePath(profile, did) }}
            onClick={() => setOpen(false)}
            className={item}
          >
            <UserRound aria-hidden className="size-4" />
            Your listens
          </Link>
          <Link
            to="/profile/$handle/library"
            params={{ handle: profilePath(profile, did) }}
            onClick={() => setOpen(false)}
            className={item}
          >
            <ChartNoAxesColumn aria-hidden className="size-4" />
            Library
          </Link>
          <Link to="/add" onClick={() => setOpen(false)} className={item}>
            <CirclePlus aria-hidden className="size-4" />
            Add listens
          </Link>
          <Link to="/duplicates" onClick={() => setOpen(false)} className={item}>
            <CopyCheck aria-hidden className="size-4" />
            Find duplicates
          </Link>
          {typeof exportProgress === "object" ? (
            <div className="flex items-center gap-2.5 pl-3 text-sm">
              <LoaderCircle
                aria-hidden
                className="size-4 shrink-0 motion-safe:animate-spin"
              />
              <span role="status">{progressLabel(exportProgress)}</span>
              <button
                type="button"
                onClick={cancelExport}
                aria-label="Cancel download"
                title="Cancel download"
                className="ml-auto rounded-xl p-2.5 hover:bg-teal-500/10"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void startExport()}
              className={item}
            >
              <Download aria-hidden className="size-4" />
              Download listens (ZIP)
            </button>
          )}
          {typeof exportProgress === "string" && (
            <div className="px-3 pb-2 text-xs">
              <p role="alert" className="text-red-700 dark:text-red-300">
                {exportProgress === "failed"
                  ? "Couldn’t read your account archive. Try again or download the listens Teal has indexed."
                  : "Couldn’t download your indexed listens. Please try again."}
              </p>
              <button
                type="button"
                onClick={() => void startExport("index")}
                className="mt-1 text-teal-700 underline dark:text-teal-300"
              >
                Download indexed listens (JSON)
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              void signOut();
            }}
            className={item}
          >
            <LogOut aria-hidden className="size-4" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
