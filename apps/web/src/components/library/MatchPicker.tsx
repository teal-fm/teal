import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Search } from "lucide-react";
import type { PlayView } from "@teal/lexicons/src/fm/teal/feed/defs";
import { searchMusicbrainz } from "@teal/client/oldStamp";
import { displayArtists } from "@teal/client/teal/api";
import { musicBrainzToPlayView } from "@teal/client/teal/compose";
import type { LibraryPlay } from "@teal/client/teal/library";
import { countLabel } from "@teal/client/teal/music";
import { Button, Cover, ErrorNotice, Field, Loading } from "~/ds";
import { RecordingOption } from "~/components/log/SongLog";

function FindRecording({ play, choice, onChoose }: { play: PlayView; choice?: PlayView; onChoose: (match: PlayView) => void }) {
  const [fields, setFields] = useState({ track: play.trackName, artist: play.artists[0]?.artistName ?? "", release: play.releaseName ?? "" });
  const [search, setSearch] = useState(fields);

  const matches = useQuery({
    queryKey: ["library-match", search],
    queryFn: () => searchMusicbrainz(search, { throwOnError: true }),
    retry: false,
    staleTime: 10 * 60_000,
  });

  return (
    <>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(fields);
        }}
      >
        <Field required label="Track" value={fields.track} onChange={(e) => setFields({ ...fields, track: e.target.value })} />
        <Field label="Artist" value={fields.artist} onChange={(e) => setFields({ ...fields, artist: e.target.value })} />
        <div className="flex items-end gap-3 sm:col-span-2">
          <div className="min-w-0 flex-1">
            <Field label="Album" value={fields.release} onChange={(e) => setFields({ ...fields, release: e.target.value })} />
          </div>
          <Button
            type="submit"
            icon={Search}
            label="Search"
            className="h-12 self-end"
            variant="secondary"
            disabled={!fields.track.trim() || matches.isFetching}
          />
        </div>
      </form>
      {matches.isLoading ? (
        <Loading label="Searching MusicBrainz" className="py-6" />
      ) : matches.isError ? (
        <ErrorNotice title="MusicBrainz didn’t respond" onRetry={() => matches.refetch()} />
      ) : !matches.data?.length ? (
        <p>No matches. Try a shorter title or remove the album.</p>
      ) : (
        <div role="radiogroup" aria-label="MusicBrainz recordings" className="flex max-h-[36dvh] flex-col gap-2 overflow-y-auto">
          {matches.data.map((recording) => (
            <RecordingOption
              key={recording.id}
              recording={recording}
              chosen={choice?.recordingMbId === `mbid:${recording.id}`}
              onChoose={(release) => onChoose(musicBrainzToPlayView(recording, release))}
            />
          ))}
        </div>
      )}
    </>
  );
}

export function MatchPicker({
  groups,
  choices,
  onChoose,
}: {
  groups: LibraryPlay[][];
  choices: Map<string, PlayView>;
  onChoose: (plays: LibraryPlay[], match?: PlayView) => void;
}) {
  const [index, setIndex] = useState(0);
  const group = groups[index];
  const play = group[0];
  const choice = choices.get(play.rkey);

  return (
    <>
      <p className="text-sm text-ink-2">
        Choose a recording for each group of repeats. Only matched scrobbles will change. The selected recording replaces the title,
        artist credits and available album details.
      </p>
      {groups.length > 1 ? (
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
          Song {index + 1} of {groups.length}
          <select
            className="h-11 w-full rounded-xl border border-hair bg-glass px-3 text-base"
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            {groups.map(([p, ...rest], i) => (
              <option value={i} key={p.rkey}>
                {choices.has(p.rkey) ? "✓ " : ""}
                {p.trackName} · {displayArtists(p)} · {p.releaseName} ({rest.length + 1})
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="flex items-center gap-3 rounded-xl bg-tint-soft p-3">
        <Cover releaseMbId={choice?.releaseMbId ?? play.releaseMbId} size={42} radius={7} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">
            {countLabel(group.length, "scrobble")} · {play.trackName}
          </p>
          <p className="text-sm">
            {choice
              ? `→ ${choice.trackName} · ${displayArtists(choice)} · ${choice.releaseName ?? "Keep album"}`
              : [displayArtists(play), play.releaseName].filter(Boolean).join(" · ")}
          </p>
        </div>
        {choice ? (
          <button type="button" className="text-sm font-bold text-tint underline" onClick={() => onChoose(group)}>
            Clear
          </button>
        ) : null}
      </div>
      <FindRecording key={play.rkey} play={play} choice={choice} onChoose={(match) => onChoose(group, match)} />
      {index + 1 < groups.length ? (
        <Button
          label={choice ? "Next song" : "Skip this song"}
          icon={choice ? Check : undefined}
          size="sm"
          variant="secondary"
          onClick={() => setIndex(index + 1)}
        />
      ) : null}
    </>
  );
}
