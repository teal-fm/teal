import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "@teal/client/utils";

/** A surface shared by panels, lists and posts. */
export const Glass = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & { strong?: boolean; as?: "div" | "section" | "nav" | "aside" | "article" | "header" }>(
  function Glass({ className, strong, as: Tag = "div", ...props }, ref) {
    return (
      <Tag
        ref={ref}
        className={cn(
          "overflow-hidden rounded-[20px] border border-glass-edge shadow-[0_2px_3px_#192f3004]",
          strong ? "bg-glass-strong" : "bg-glass",
          className,
        )}
        {...props}
      />
    );
  },
);
