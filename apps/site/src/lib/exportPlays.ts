export interface ExportPage {
  plays: { uri: string; cid: string; record: string }[];
  cursor?: string;
}

/** Keep one page of records in JS at a time. Only offer a complete file. */
export async function exportPlays(
  did: string,
  fetchPage: (cursor?: string) => Promise<ExportPage>,
  onProgress: (count: number) => void,
): Promise<Blob> {
  const parts: BlobPart[] = ["["];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  let count = 0;
  do {
    const page = await fetchPage(cursor);
    const entries = page.plays.map(({ uri, cid, record }) => {
      if (!uri.startsWith(`at://${did}/`) || typeof cid !== "string") {
        throw new Error("Unexpected play in export");
      }
      // Validate the record but keep the original text, including integers
      // outside JavaScript's safe range.
      const value: unknown = JSON.parse(record);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Invalid play record");
      }
      return `{"uri":${JSON.stringify(uri)},"cid":${JSON.stringify(cid)},"value":${record}}`;
    });
    if (entries.length) {
      parts.push(new Blob([count ? ",\n" : "\n", entries.join(",\n")]));
      count += entries.length;
      onProgress(count);
    }
    cursor = page.cursor;
    if (cursor) {
      if (!entries.length || cursors.has(cursor)) {
        throw new Error("Export pagination stalled");
      }
      cursors.add(cursor);
    }
  } while (cursor);

  return new Blob([...parts, "\n]\n"], { type: "application/json" });
}

export function downloadPlays(file: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  const extension = file.type === "application/zip" ? "zip" : "json";
  link.download = `teal-plays-${new Date().toISOString().slice(0, 10)}.${extension}`;
  link.click();
  // Give the browser time to start reading the file before releasing it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export type ArchiveProgress = { bytes: number } | { count: number };

/** Keep repository parsing and compression off the UI thread. Terminating
 * the worker also cancels an in-flight download and releases the CAR. */
export async function downloadArchive(
  did: string,
  pds: string,
  signal: AbortSignal,
  onProgress: (progress: ArchiveProgress) => void,
): Promise<Blob> {
  signal.throwIfAborted();
  const worker = new Worker(
    new URL("./playArchive.worker.ts", import.meta.url),
    {
      type: "module",
    },
  );
  try {
    return await new Promise<Blob>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      worker.onerror = reject;
      worker.onmessage = ({
        data,
      }: MessageEvent<ArchiveProgress | Blob | "failed">) => {
        if (data === "failed") reject(new Error("Could not export repository"));
        else if (data instanceof Blob) resolve(data);
        else onProgress(data);
      };
      worker.postMessage({ did, pds });
    });
  } finally {
    worker.terminate();
  }
}
