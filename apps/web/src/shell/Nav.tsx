import { useEffect, useRef } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Bell, Compass, House, LibraryBig, MessagesSquare, Search, Settings, SquarePen } from "lucide-react";
import { cn } from "@teal/client/utils";
import { A, Avatar, Icon, LinkButton, useGo } from "~/ds";
import { useAuth } from "~/lib/auth";

const links = [
  { label: "Home", href: "/", icon: House },
  { label: "Explore", href: "/search", icon: Compass },
  { label: "Library", href: "/library", icon: LibraryBig },
  { label: "Community", href: "/community", icon: MessagesSquare },
];

function SearchBox() {
  const go = useGo();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.altKey || e.ctrlKey || e.metaKey || document.querySelector("dialog[open]")) return;

      if (e.target instanceof HTMLElement && (e.target.matches("input,textarea,select") || e.target.isContentEditable)) return;

      e.preventDefault();

      if (ref.current?.offsetWidth) ref.current.focus();
      else void go("/search");
    };

    document.addEventListener("keydown", key);

    return () => document.removeEventListener("keydown", key);
  }, [go]);

  return (
    <form
      role="search"
      className="hidden h-10 min-w-0 w-full max-w-[295px] items-center gap-2 rounded-full border border-hair bg-ground px-3.5 text-ink-2 focus-within:border-tint min-[1180px]:flex"
      onSubmit={(event) => {
        event.preventDefault();
        const term = ref.current?.value.trim();
        void go(term ? `/search?q=${encodeURIComponent(term)}` : "/search");
        event.currentTarget.reset();
      }}
    >
      <Search size={17} aria-hidden />
      <input
        ref={ref}
        className="field-in-panel min-w-0 flex-1 text-sm"
        type="search"
        placeholder="Search music and people"
        aria-label="Search music and people"
      />
      <kbd className="rounded-md border border-hair bg-glass px-1.5 text-xs">/</kbd>
    </form>
  );
}

export function Nav() {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const viewer = useAuth((state) => state.agent?.did);
  const profile = useAuth((state) => state.profile);

  const current =
    path.startsWith("/music") || path.startsWith("/:o/music")
      ? "/search"
      : path.startsWith("/post/") || path === "/compose"
        ? "/community"
        : path;

  return (
    <header className="border-b border-hair bg-glass">
      <div className="site-width flex h-16 items-center gap-3 nav:h-[76px] nav:gap-6">
        <A
          href="/"
          aria-label="Teal home"
          className="mr-auto flex items-center gap-2 text-[27px] font-black tracking-[-0.07em] nav:mr-4"
        >
          <svg viewBox="0 0 40 40" width="37" height="37" aria-hidden>
            <circle cx="20" cy="20" r="20" fill="#08ab94" />
            <path d="M8 19v3m6-9v14m6-19v24m6-18v12m6-8v4" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
          </svg>
          <span>
            teal<span className="text-tint max-[360px]:hidden">.fm</span>
          </span>
        </A>
        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-hair bg-glass px-1 pt-1 pb-[max(.25rem,env(safe-area-inset-bottom))] nav:static nav:mr-auto nav:justify-start nav:gap-1 nav:border-none nav:p-0"
        >
          {links.map(({ label, href, icon }) => (
            <A
              key={href}
              href={href}
              aria-current={current === href ? "page" : undefined}
              className={cn(
                "flex min-w-[70px] flex-col items-center gap-1 rounded-xl px-2 py-2 text-[11px] font-bold transition-colors nav:min-w-0 nav:flex-row nav:gap-2 nav:rounded-full nav:px-3.5 nav:py-2.5 nav:text-[15px]",
                current === href ? "text-tint nav:bg-tint-soft" : "text-ink-2 hover:bg-fill hover:text-ink",
              )}
            >
              <Icon icon={icon} size={19} className="text-current" />
              {label}
            </A>
          ))}
        </nav>
        {path !== "/search" ? (
          <>
            <SearchBox />
            <A href="/search" aria-label="Search music and people" className="hidden rounded-full p-2 text-ink-2 hover:bg-fill nav:block min-[1180px]:hidden">
              <Search size={20} />
            </A>
          </>
        ) : null}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {viewer ? (
            <>
              <A href="/compose" className="nav-icon" aria-label="Post a song" title="Post a song">
                <SquarePen size={19} />
              </A>
              <A href="/notifications" className="nav-icon" aria-label="Activity" title="Activity">
                <Bell size={20} />
              </A>
            </>
          ) : null}
          <A href="/settings" className="nav-icon" aria-label="Settings" title="Settings">
            <Settings size={20} />
          </A>
          {viewer ? (
            <A href="/me" aria-label="Your profile" className="ml-1 rounded-full">
              <Avatar
                did={viewer}
                avatar={profile?.teal?.avatar ?? profile?.bsky?.avatar}
                name={profile?.teal?.displayName ?? profile?.bsky?.handle}
                size={36}
              />
            </A>
          ) : (
            <LinkButton href="/auth/login" label="Sign in" className="ml-1 h-10 px-5 text-sm" />
          )}
        </div>
      </div>
    </header>
  );
}
