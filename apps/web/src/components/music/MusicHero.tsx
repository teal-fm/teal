import { isValidElement, type ReactNode } from "react";
import { AmbientSource, Cover, coverUri, Heading } from "~/ds";

/**
 * The top of an artist, album, or song page: big artwork that tints the backdrop,
 * then the title and its context lines.
 */
export function MusicHero({
  releaseMbId,
  imageUri,
  round,
  title,
  lines,
  actions,
}: {
  releaseMbId?: string;
  /** Artwork that isn't a release cover, such as an artist photo. */
  imageUri?: string;
  round?: boolean;
  title: string;
  lines: ReactNode[];
  actions?: ReactNode;
}) {
  const ambient = imageUri ?? coverUri(releaseMbId);

  return (
    <header className="flex flex-col gap-5 rounded-[24px] bg-tint-soft p-5 sm:flex-row sm:items-center sm:gap-8 sm:p-8">
      <AmbientSource uri={ambient} className="w-[145px] shrink-0 self-start sm:w-[195px]">
        <Cover releaseMbId={imageUri ? undefined : releaseMbId} uri={imageUri} label={title} radius={round ? 120 : 16} className="shadow-lg" eager />
      </AmbientSource>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Heading level={1} size="hero" onBackdrop className="line-clamp-3 break-words">
          {title}
        </Heading>
        {lines.map((line, i) =>
          !isValidElement(line) && line != null && line !== false ? (
            <p key={i} className="halo text-[16px] text-ink-2">
              {line}
            </p>
          ) : (
            <div key={i}>{line}</div>
          ),
        )}
        {actions ? <div className="mt-3 flex flex-wrap items-start gap-2.5">{actions}</div> : null}
      </div>
    </header>
  );
}
