import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Disc3 } from "lucide-react";
import { getTopReleases } from "@teal/client/teal/api";
import { countLabel } from "@teal/client/teal/music";
import { musicAlbumHref } from "@teal/client/teal/routes";
import { A, Cover, ErrorNotice, Heading, Loading, Notice } from "~/ds";

export const albumsQuery = { queryKey: ["top-releases"], queryFn: () => getTopReleases(24) };

export function TopAlbums() {
  const albums = useQuery(albumsQuery);
  const shelf = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });

  useEffect(() => {
    const el = shelf.current;

    if (!el) return;
    const check = () => setEdge({ start: el.scrollLeft < 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
    const resize = new ResizeObserver(check);
    resize.observe(el);
    el.addEventListener("scroll", check);

    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", check);
    };
  }, [albums.data]);

  const move = (direction: number) => {
    const el = shelf.current;

    if (el)
      el.scrollBy({
        left: direction * el.clientWidth,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
  };

  return (
    <section aria-label="Top albums">
      <div className="mb-4 flex items-center justify-between">
        <Heading className="flex items-center gap-2.5">
          <Disc3 className="text-tint" size={23} aria-hidden />
          Top albums
        </Heading>
        {albums.data?.releases.length ? (
          <div className="flex gap-2">
            {[-1, 1].map((direction) => (
              <button
                key={direction}
                type="button"
                className="shelf-arrow"
                aria-label={direction < 0 ? "Previous albums" : "Next albums"}
                disabled={direction < 0 ? edge.start : edge.end}
                onClick={() => move(direction)}
              >
                {direction < 0 ? <ChevronLeft size={19} /> : <ChevronRight size={19} />}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {albums.isLoading ? (
        <Loading />
      ) : albums.isError ? (
        <ErrorNotice title="Albums didn’t load" onRetry={() => albums.refetch()} />
      ) : !albums.data?.releases.length ? (
        <Notice title="No albums ranked yet" />
      ) : (
        <ul ref={shelf} className="album-shelf scrollbar-none">
          {albums.data.releases.map((item, i) => (
            <li key={`${item.mbid}-${item.name}`} className="min-w-0 snap-start">
              <A href={musicAlbumHref("music", item.name ?? "", item.mbid ?? "")} className="group block rounded-xl">
                <Cover
                  releaseMbId={item.mbid}
                  label={item.name}
                  radius={14}
                  className="shadow-sm transition-transform group-hover:-translate-y-1"
                  eager={i < 6}
                  ambient
                />
                <p className="mt-2.5 truncate text-[15px] font-bold tracking-tight group-hover:text-tint" title={item.name}>
                  {item.name}
                </p>
                <p className="text-[13px] text-ink-2">{countLabel(item.playCount ?? 0, "scrobble")}</p>
              </A>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
