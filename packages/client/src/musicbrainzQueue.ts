// Rate limiting: MusicBrainz requires max 1 request/second.
// Override with MB_RATE_LIMIT_MS=0 when using a rotating proxy (e.g., eval harness).
const MB_RATE_LIMIT_MS = (() => {
  if (typeof process !== "undefined" && process.env?.MB_RATE_LIMIT_MS != null) {
    const v = parseInt(process.env.MB_RATE_LIMIT_MS, 10);

    return Number.isFinite(v) && v >= 0 ? v : 1100;
  }

  return 1100;
})();

/** Space request starts, including retries. Interactive searches go before queued artwork. */
export function musicBrainzQueue(intervalMs: number) {
  const search: Array<() => void> = [];
  const artwork: Array<() => void> = [];
  let nextAt = 0;
  let scheduled = false;

  function dispatch() {
    const delay = nextAt - Date.now();

    if (delay > 0) {
      scheduled = true;
      setTimeout(dispatch, delay);

      return;
    }

    scheduled = false;
    const start = search.shift() ?? artwork.shift();

    if (!start) return;
    nextAt = Date.now() + intervalMs;
    start();

    if (search.length || artwork.length) dispatch();
  }

  return (kind: "search" | "artwork") => new Promise<void>((resolve) => {
    const queue = kind === "search" ? search : artwork;
    queue.push(resolve);

    if (!scheduled) dispatch();
  });
}

export const waitForMusicBrainz = musicBrainzQueue(MB_RATE_LIMIT_MS);
