import { bulkChangesFromText, updateSelectedPlayRecords } from "../teal/bulkPlayRecords";
import { inLibrary, isEditablePlay, linkRecording, recordingGroups, type LibraryPlay } from "../teal/library";
import { editableRecordFromPlay } from "../teal/playRecords";

const did = "did:plc:owner";

const play: LibraryPlay = {
  uri: "at://did:plc:owner/fm.teal.feed.play/one",
  cid: "initial",
  rkey: "one",
  authorDid: did,
  trackName: "Solo",
  artists: [{ artistName: "Artist" }],
  releaseName: "Deluxe",
  recordingMbId: "mbid:previous",
  trackMbId: "mbid:old-track",
  releaseMbId: "mbid:original",
  playedTime: "2026-01-01T01:02:03Z",
  originUri: "https://example.com/track",
  submissionClientAgent: "original",
};

it("only selects records with the viewer, collection, key and version shown", () => {
  expect(isEditablePlay(play, did)).toBe(true);
  expect(isEditablePlay(play, "did:plc:other")).toBe(false);
  expect(isEditablePlay({ ...play, rkey: "two" }, did)).toBe(false);
  expect(isEditablePlay({ ...play, cid: undefined }, did)).toBe(false);
  expect(isEditablePlay({ ...play, uri: "at://did:plc:owner/fm.teal.alpha.feed.play/one" }, did)).toBe(false);
});

it("filters pending edits by title, artist, album and recording link", () => {
  for (const q of ["SOL", "rtist", "deluxe"]) expect(inLibrary(play, { q, linked: "true" })).toBe(true);
  expect(inLibrary(play, { linked: "false" })).toBe(false);
  expect(inLibrary({ ...play, recordingMbId: undefined }, { linked: "false" })).toBe(true);
});

it("offers one choice per repeated song while retaining artist and edition boundaries", () => {
  const groups = recordingGroups([
    play,
    { ...play, trackName: "SOLO" },
    { ...play, releaseMbId: "mbid:alternate" },
    { ...play, artists: [{ artistName: "Other" }] },
    { ...play, recordingMbId: "mbid:other" },
  ]);

  expect(groups.map((group) => group.length)).toEqual([2, 1, 1, 1]);
});

it("retains listen provenance while relinking identity and clears stale legacy credits", () => {
  const record = { ...editableRecordFromPlay(play), artistNames: ["old"], custom: true };

  const match = {
    ...play,
    artists: [{ artistName: "Artist", artistMbId: "mbid:artist" as const }],
    recordingMbId: "mbid:new" as const,
    releaseName: "New",
    releaseMbId: "mbid:new-release" as const,
    playedTime: undefined,
    originUri: undefined,
  };

  const next = linkRecording(record, match);
  expect(next).toMatchObject({
    originUri: play.originUri,
    playedTime: play.playedTime,
    submissionClientAgent: "original",
    custom: true,
    artists: match.artists,
    recordingMbId: "mbid:new",
    releaseMbId: "mbid:new-release",
    releaseName: "New",
  });
  expect(next.artistNames).toBeUndefined();
  expect(next.trackMbId).toBeUndefined();
  expect(linkRecording(record, { ...match, releaseMbId: undefined }).releaseMbId).toBe(play.releaseMbId);
});

it("mass renames titles without blanking other fields or keeping a stale track ID", async () => {
  const confirmed = jest.fn();
  await updateSelectedPlayRecords(["one", "two"], bulkChangesFromText("", "", " New name "), {
    load: async () => ({ record: editableRecordFromPlay(play), swapRecord: play.cid }),
    put: async (rkey, record, cid) => {
      expect(cid).toBe(play.cid);
      expect(record.trackName).toBe("New name");
      expect(record.recordingMbId).toBeUndefined();
      expect(record.releaseName).toBe("Deluxe");

      return { uri: rkey, cid: "saved" };
    },
    confirmed,
  });
  expect(confirmed).toHaveBeenCalledTimes(2);
});
