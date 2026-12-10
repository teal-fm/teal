import { Link } from "@tanstack/react-router";

export function FilterTabs({ isLoading }: { isLoading?: boolean }) {
  return (
    <nav
      aria-label="Self"
      className="flex flex-wrap gap-1 rounded-full bg-black/5 p-1 dark:bg-white/5"
    >
      <Link
        to="."
        search={(prev: Record<string, unknown>) => ({
          ...prev,
          self: prev.self ? undefined : true,
        })}
        replace
        disabled={isLoading}
        title={isLoading ? "Loading plays..." : undefined}
        resetScroll={false}
        className={
          "rounded-full px-3 py-1 text-sm" +
          (isLoading
            ? ""
            : " transition-colors hover:bg-black/5 aria-[current=page]:bg-teal-500 aria-[current=page]:text-white dark:hover:bg-white/10")
        }
      >
        Me
      </Link>
    </nav>
  );
}
