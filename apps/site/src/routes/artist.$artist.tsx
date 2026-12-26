import { createFileRoute, isNotFound } from "@tanstack/react-router";

import {
  MusicPage,
  musicSearch,
  type ArtistPageData,
} from "~/components/MusicPage";
import { getMoreMusicStats, getPlays } from "~/lib/api";

/** How long listens wait for stats, so that quick ones need no placeholders. */
const STATS_GRACE_MS = 500;

export const Route = createFileRoute("/artist/$artist")({
  validateSearch: musicSearch,
  loaderDeps: ({ search }) => ({
    period: search.period ?? "all",
  }),
  // Counting a popular artist's listens takes many seconds, so slow stats
  // follow the latest listens as a promise.
  loader: async ({ params, deps: { period } }) => {
    const music = { artist: params.artist };
    const asked = getMoreMusicStats({ data: { music, period, offset: 0 } });
    const stats = asked.catch((error: unknown) => {
      if (!isNotFound(error)) console.error("artist stats unavailable", error);

      return null;
    });
    const plays = await getPlays({ data: music });
    // Only the stats can tell an artist nobody has played, which is a 404.
    if (plays.plays.length === 0) await asked;
    const data: ArtistPageData = { music, period, plays, answer: stats };
    // Once they're in, a page opened later, such as a preloaded one, shows them at once.
    const arrived = stats.then((answer) => {
      data.answer = answer;
    });
    await Promise.race([
      arrived,
      new Promise((resolve) => setTimeout(resolve, STATS_GRACE_MS)),
    ]);
    const { answer } = data;
    // The stats know the usual spelling; until then, the latest listen's will do.
    const title =
      (answer instanceof Promise ? undefined : answer?.stats.artist) ??
      plays.plays[0]?.artists[0] ??
      music.artist;

    return { title, data };
  },
  head: ({ loaderData, params }) => ({
    meta: [{ title: `${loaderData?.title ?? params.artist} · teal.fm` }],
  }),
  component: () => <MusicPage {...Route.useLoaderData()} />,
});
