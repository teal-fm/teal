import { useEffect, useRef, useState } from "react";

export const dropdownMenu =
  "absolute right-0 top-full z-30 mt-2 rounded-2xl border border-neutral-400/20 bg-white/95 p-2 text-left shadow-xl backdrop-blur-xl dark:bg-gray-900/95";
export const dropdownItem =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm hover:bg-teal-500/10";

/** Whether a dropdown is open. Escape, or a press outside `root`, closes it. */
export function useDropdown() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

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

  return { open, setOpen, root };
}
