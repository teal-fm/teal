import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { $validate as validatePlay } from "@teal/lexicons/src/fm/teal/feed/play";
import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";
import { patchActorPlays } from "@teal/client/hooks/useProfile";
import { removePendingListens, retainConfirmedListens } from "@teal/client/pendingListenStore";
import { usePdsAgent } from "@teal/client/session";
import { displayArtists } from "@teal/client/teal/api";
import { bulkChangesFromText, updateSelectedPlayRecords } from "@teal/client/teal/bulkPlayRecords";
import { linkRecording, recordingGroups, type LibraryPlay } from "@teal/client/teal/library";
import { countLabel } from "@teal/client/teal/music";
import { deletePlayRecord, loadPlayRecord, putPlayRecord, withEditedIdentity } from "@teal/client/teal/playRecords";
import { Button, ButtonRow, Dialog, Field } from "~/ds";
import { useAuth } from "~/lib/auth";
import { MatchPicker } from "./MatchPicker";

export type EditMode = "rename" | "link" | "delete";

const titles = { rename: "Edit scrobbles", link: "Link to MusicBrainz", delete: "Delete scrobbles?" };

export function EditSelection({
  did,
  selected,
  mode,
  onDone,
}: {
  did: string;
  selected: LibraryPlay[];
  mode: EditMode;
  onDone: (completed: Set<string>, message?: string) => void;
}) {
  const client = useQueryClient();
  const agent = usePdsAgent();
  const [track, setTrack] = useState("");
  const [artists, setArtists] = useState("");
  const [album, setAlbum] = useState("");
  const [choices, setChoices] = useState(new Map<string, PlayView>());
  const [review, setReview] = useState(mode === "delete");
  const [done, setDone] = useState<number | null>(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  const groups = useMemo(() => recordingGroups(selected), [selected]);
  const changes = bulkChangesFromText(artists, album, track);
  const targets = mode === "link" ? selected.filter((play) => choices.has(play.rkey)) : selected;
  const valid = targets.length > 0 && (mode !== "rename" || (Object.keys(changes).length > 0 && changes.artists?.length !== 0));
  const count = countLabel(targets.length, "scrobble");
  const busy = done !== null;

  const close = () => {
    if (!busy) onDone(new Set());
  };

  const save = async () => {
    if (!agent || agent.did !== did || busy || !valid || !review) return;
    stop.current = false;
    setDone(0);
    const completed = new Set<string>();
    const records = new Map(targets.map((play) => [play.rkey, play]));

    function confirm(rkey: string) {
      completed.add(rkey);
      setDone(completed.size);
      client.removeQueries({ queryKey: ["listen", did, rkey] });
      client.removeQueries({ queryKey: ["play", records.get(rkey)?.uri], type: "inactive" });
    }

    function checkSession() {
      if (stop.current || useAuth.getState().agent !== agent) throw new Error("Stopped");
    }

    let failed = false;

    try {
      if (mode === "delete") {
        for (const play of targets) {
          checkSession();
          await deletePlayRecord(agent, did, play.rkey, play.cid);
          removePendingListens(did, [play.uri]);
          confirm(play.rkey);
        }
      } else {
        await updateSelectedPlayRecords(
          [...records.keys()],
          {
            transform: (record, rkey) => {
              const match = choices.get(rkey);
              const next = match ? linkRecording(record, match) : withEditedIdentity(record, changes);
              validatePlay(next);

              return next;
            },
          },
          {
            load: async (rkey) => {
              checkSession();
              const current = await loadPlayRecord(agent, did, rkey);

              if (!current.swapRecord || current.swapRecord !== records.get(rkey)?.cid) throw new Error("Scrobble changed.");

              return current;
            },
            put: (rkey, record, cid) => {
              checkSession();

              return putPlayRecord(agent, did, rkey, record, cid);
            },
            confirmed: (write) => {
              retainConfirmedListens(did, [write]);
              confirm(write.uri.slice(write.uri.lastIndexOf("/") + 1));
            },
          },
        );
      }
    } catch {
      failed = true;
    }

    patchActorPlays(client, did, (play) => {
      if (!play.rkey || !completed.has(play.rkey)) return play;

      if (mode === "delete") return null;
      const match = choices.get(play.rkey);
      const original = { ...play, $type: "fm.teal.feed.play" as const };
      const update = match ? linkRecording(original, match) : withEditedIdentity(original, changes);

      return { ...play, ...update, $type: play.$type, artists: update.artists ?? play.artists };
    });
    client.removeQueries({ queryKey: ["actor-plays-recent", did] });
    const result = `${mode === "delete" ? "Deleted" : "Saved"} ${countLabel(completed.size, "scrobble")}.`;
    onDone(
      completed,
      failed
        ? `${result} ${stop.current ? "Stopped." : "A record changed or couldn’t be saved."} The rest are still selected. Refresh before retrying.`
        : result,
    );
  };

  return (
    <Dialog title={titles[mode]} onClose={close} className="max-h-[92dvh] max-w-[580px] overflow-y-auto bg-glass">
      {busy ? (
        <div className="flex flex-col gap-3">
          <p role="status">
            {done} of {count} {mode === "delete" ? "deleted" : "saved"}
          </p>
          <progress className="w-full accent-tint" max={targets.length} value={done ?? 0} />
          <Button
            label="Stop after this scrobble"
            variant="secondary"
            onClick={() => {
              stop.current = true;
            }}
          />
        </div>
      ) : (
        <>
          {review ? (
            <>
              <p>
                {mode === "delete"
                  ? `Permanently delete ${count} from your account? This can’t be undone.`
                  : `These changes will update ${count} in your account. Play times and sources will stay the same.`}
              </p>
              <ul className="max-h-[38dvh] overflow-y-auto rounded-xl border border-hair px-3 text-sm">
                {groups.map((group) => {
                  const first = group[0];
                  const choice = choices.get(first.rkey);

                  if (mode === "link" && !choice) return null;

                  return (
                    <li key={first.uri} className="border-b border-hair py-3 break-words last:border-none">
                      <p className="font-semibold">
                        {group.length} × {[first.trackName, displayArtists(first), first.releaseName].filter(Boolean).join(" · ")}
                      </p>
                      {mode !== "delete" ? (
                        <p className="mt-1 text-tint">
                          →{" "}
                          {[
                            choice?.trackName ?? changes.trackName ?? first.trackName,
                            choice ? displayArtists(choice) : artists.trim() || displayArtists(first),
                            choice?.releaseName ?? changes.releaseName ?? first.releaseName,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : mode === "rename" ? (
            <>
              <p className="text-sm text-ink-2">
                Leave fields blank to keep their values. Renaming a track or album clears its existing MusicBrainz link.
              </p>
              <Field label="Track title" maxLength={256} value={track} onChange={(e) => setTrack(e.target.value)} />
              <Field
                label="Artists"
                hint="Separate artists with commas."
                value={artists}
                onChange={(e) => setArtists(e.target.value)}
              />
              <Field label="Album" maxLength={256} value={album} onChange={(e) => setAlbum(e.target.value)} />
            </>
          ) : (
            <MatchPicker
              groups={groups}
              choices={choices}
              onChoose={(plays, choice) => {
                const next = new Map(choices);

                for (const p of plays) {
                  if (choice) next.set(p.rkey, choice);
                  else next.delete(p.rkey);
                }

                setChoices(next);
              }}
            />
          )}
          <ButtonRow className="justify-end">
            {review && mode !== "delete" ? (
              <Button label="Back" variant="secondary" onClick={() => setReview(false)} />
            ) : (
              <Button label="Cancel" variant="secondary" onClick={close} />
            )}
            {review ? (
              <Button
                label={`${mode === "delete" ? "Delete" : "Save"} ${count}`}
                variant={mode === "delete" ? "destructive" : "primary"}
                disabled={!valid}
                onClick={save}
              />
            ) : (
              <Button label={`Review ${count}`} disabled={!valid} onClick={() => setReview(true)} />
            )}
          </ButtonRow>
        </>
      )}
    </Dialog>
  );
}
