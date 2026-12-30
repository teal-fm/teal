-- Rewrites names stored before the scripts did it themselves with plain
-- punctuation, as `plain` in scripts/prelude.lua does. Run it outside a
-- transaction: it commits after each listener. Safe to stop and run again.
\set ON_ERROR_STOP on
CREATE OR REPLACE FUNCTION pg_temp.plain(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(translate(name, '‘’“”‐‑', '''''""--'), '…', '...')
$$;

DO $$
DECLARE
  listener record;
  changed bigint;
  total bigint := 0;
BEGIN
  FOR listener IN SELECT id, did FROM teal_listeners ORDER BY id LOOP
    UPDATE teal_play_facts SET track = pg_temp.plain(track), artist = pg_temp.plain(artist),
      release_name = pg_temp.plain(release_name)
    WHERE listener_id = listener.id
      AND (track ~ '[‘’“”‐‑…]' OR artist ~ '[‘’“”‐‑…]' OR release_name ~ '[‘’“”‐‑…]');
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF changed > 0 THEN
      -- A new revision, so getActorStats counts their artists and tracks again.
      UPDATE teal_user_stats SET plays = plays WHERE did = listener.did;
      total := total + changed;
    END IF;
    COMMIT;
  END LOOP;
  RAISE NOTICE '% listens rewritten', total;
END $$;

-- Album artists from MusicBrainz are compared with those names.
UPDATE teal_releases SET artist = pg_temp.plain(artist) WHERE artist ~ '[‘’“”‐‑…]';
-- Pages worked out from the old names.
DELETE FROM teal_site_cache WHERE key LIKE 'music:%';
