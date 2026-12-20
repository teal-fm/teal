import { decode } from "@atcute/cbor";
import { fromUint8Array } from "@atcute/repo";
import { strToU8, Zip, ZipDeflate } from "fflate";

import { PLAY_COLLECTIONS } from "./oauth.ts";

const PLAYS_PER_FILE = 50_000;

/** Merge the two collection ranges in descending key order. On a tie the
 * stable record wins, just as it does on the site. Only decode Teal records. */
function* plays(did: string, car: Uint8Array) {
  const repo = fromUint8Array(car);
  if (repo.commit.did !== did) throw new Error("Unexpected repository");

  function* entries(collection: string) {
    const prefix = `${collection}/`;
    for (const [key, cid] of repo.tree.entries({ prefix, reverse: true })) {
      yield { key, cid, rkey: key.slice(prefix.length) };
    }
  }

  const stable = entries(PLAY_COLLECTIONS[0]);
  const alpha = entries(PLAY_COLLECTIONS[1]);
  let a = stable.next().value;
  let b = alpha.next().value;
  while (true) {
    const entry = a && (!b || a.rkey >= b.rkey) ? a : b;
    if (!entry) break;
    const bytes = repo.blocks.get(entry.cid);
    if (!bytes) throw new Error("Missing play in repository");
    yield {
      uri: `at://${did}/${entry.key}`,
      cid: entry.cid.$link,
      value: decode(bytes),
    };
    if (a?.rkey === entry.rkey) a = stable.next().value;
    if (b?.rkey === entry.rkey) b = alpha.next().value;
  }
}

/** Deflate small batches so neither the full decoded history nor a second
 * uncompressed copy of it needs to fit in the browser's JS heap. */
export function playArchive(
  did: string,
  car: Uint8Array,
  progress: (count: number) => void,
): Blob {
  const chunks: BlobPart[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });
  let number = 0;
  function startFile() {
    const name = `teal-plays-${String(++number).padStart(3, "0")}.json`;
    const file = new ZipDeflate(name, { level: 4 });
    zip.add(file);
    file.push(strToU8("[\n"));
    return file;
  }

  let file = startFile();
  let count = 0;
  let batch = "";
  for (const play of plays(did, car)) {
    if (count && count % PLAYS_PER_FILE === 0) {
      file.push(strToU8(`${batch}\n]\n`), true);
      file = startFile();
      batch = "";
    }
    if (count % PLAYS_PER_FILE) batch += ",\n";
    batch += JSON.stringify(play);
    if (++count % 500 === 0) {
      file.push(strToU8(batch));
      batch = "";
      progress(count);
    }
  }
  file.push(strToU8(`${batch}\n]\n`), true);
  zip.end();
  progress(count);
  return new Blob(chunks, { type: "application/zip" });
}
