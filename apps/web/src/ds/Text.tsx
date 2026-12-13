import type { HTMLAttributes } from "react";
import { cn } from "@teal/client/utils";

const HEADING_SIZES = {
  screen: "text-[32px] leading-tight font-extrabold tracking-[-0.045em] sm:text-[38px]",
  hero: "text-[30px] leading-[1.08] font-extrabold tracking-[-0.048em] sm:text-[44px]",
  title: "text-[21px] leading-tight font-extrabold tracking-[-0.035em] sm:text-[23px]",
  card: "text-[17px] leading-[22px] font-semibold",
} as const;

/** A heading at its document level. `onBackdrop` adds the halo for text set on the blurred covers. */
export function Heading({
  level = 2,
  size = level === 1 ? "screen" : "title",
  onBackdrop,
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement> & {
  level?: 1 | 2 | 3;
  size?: keyof typeof HEADING_SIZES;
  onBackdrop?: boolean;
}) {
  const Tag = `h${level}` as const;

  return <Tag className={cn("text-ink", HEADING_SIZES[size], onBackdrop && "halo", className)} {...props} />;
}
