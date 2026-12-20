import { playArchive } from "./playArchive";

interface Request {
  did: string;
  pds: string;
}

async function readRepo({ did, pds }: Request) {
  const url = new URL("/xrpc/com.atproto.sync.getRepo", pds);
  if (url.protocol !== "https:") throw new Error("Expected an HTTPS PDS");
  url.searchParams.set("did", did);
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok || !response.body) throw new Error("No repository");

  // A PDS may stream the CAR without a Content-Length.
  let bytes = 0;
  let reported = 0;
  const stream = response.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes - reported >= 1_000_000) {
          postMessage({ bytes });
          reported = bytes;
        }
        controller.enqueue(chunk);
      },
    }),
  );
  const car = new Uint8Array(await new Response(stream).arrayBuffer());
  postMessage({ count: 0 });
  return playArchive(did, car, (count) => postMessage({ count }));
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    postMessage(await readRepo(data));
  } catch {
    postMessage("failed");
  }
};
