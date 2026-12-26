CREATE UNIQUE INDEX IF NOT EXISTS teal_facts_key ON teal_play_facts (listener_id, rkey);
-- next
CREATE INDEX IF NOT EXISTS teal_facts_time ON teal_play_facts (played_at DESC);
-- next
CREATE INDEX IF NOT EXISTS teal_facts_listener ON teal_play_facts (listener_id, played_at DESC);
-- next
-- Hashes narrow the scan. Every caller also compares the complete names.
CREATE INDEX IF NOT EXISTS teal_facts_artist ON teal_play_facts
  (hashtext(lower(artist)), played_at DESC);
-- next
CREATE INDEX IF NOT EXISTS teal_facts_track ON teal_play_facts
  (hashtext(lower(artist)), hashtext(lower(track)), played_at DESC);
-- next
CREATE INDEX IF NOT EXISTS teal_facts_release ON teal_play_facts
  (hashtext(lower(artist)), hashtext(lower(release_name)), played_at DESC)
  WHERE release_name IS NOT NULL;
-- next
-- An album whoever its tracks are by, for album pages.
CREATE INDEX IF NOT EXISTS teal_facts_album ON teal_play_facts
  (hashtext(lower(release_name)), played_at DESC)
  WHERE release_name IS NOT NULL;
-- next
-- The newest play of an album that has a release ID, for covers. Without it, an
-- album nobody has linked to a release is read in full for every play listed.
CREATE INDEX IF NOT EXISTS teal_facts_cover ON teal_play_facts
  (hashtext(lower(artist)), hashtext(lower(release_name)), played_at DESC)
  WHERE release_name IS NOT NULL AND release_mbid IS NOT NULL;
