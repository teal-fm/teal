-- Run with psql in a disposable database. Nothing in public is visible.
\set ON_ERROR_STOP on
CREATE SCHEMA teal_storage_test;
SET search_path = teal_storage_test;
CREATE TABLE teal_plays (
  did text, rkey text, uri text, stable boolean, played_at text COLLATE "C",
  track text, artist text, release_name text, release_mbid text,
  PRIMARY KEY (did,rkey)
);
CREATE TABLE teal_user_stats (did text PRIMARY KEY, plays bigint);
CREATE FUNCTION teal_count_plays() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO teal_user_stats VALUES (NEW.did,1)
      ON CONFLICT (did) DO UPDATE SET plays=teal_user_stats.plays+1;
  ELSE
    UPDATE teal_user_stats SET plays=plays-1 WHERE did=OLD.did;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER teal_plays_count AFTER INSERT OR DELETE ON teal_plays
  FOR EACH ROW EXECUTE FUNCTION teal_count_plays();
INSERT INTO teal_plays VALUES
  ('a','1','at://a/fm.teal.alpha.feed.play/1',false,'1970-01-01T00:00:01Z','old',NULL,NULL,NULL),
  ('a','2','at://a/fm.teal.feed.play/2',true,'2026-01-01T01:02:03Z','track','Á','B','mbid:x');

\ir tables.sql
\ir migrate/capture.sql
\ir migrate/copy.sql
UPDATE teal_plays SET track='edited' WHERE rkey='1';
DELETE FROM teal_plays WHERE rkey='2';
INSERT INTO teal_plays VALUES
  ('b','3','at://b/fm.teal.feed.play/3',true,'2025-12-31T23:59:59Z','name','artist',NULL,NULL);
\ir indexes.sql
\ir writes.sql
\ir migrate/mirror.sql
\ir migrate/replay.sql
\ir migrate/check.sql
DO $$
BEGIN
  ASSERT (SELECT count(*)=2 FROM teal_listens);
  ASSERT (SELECT count(*)=1 FROM teal_listens WHERE played_at=1 AND track='edited');
  ASSERT (SELECT count(*)=1 FROM teal_listens WHERE uri='at://b/fm.teal.feed.play/3');
  ASSERT NOT EXISTS (SELECT FROM teal_pending);
END $$;
INSERT INTO teal_listens (did,rkey,uri,stable,played_at,track)
VALUES ('a','1','at://a/fm.teal.feed.play/1',true,2,'stable');
DO $$
BEGIN
  ASSERT (SELECT track='stable' FROM teal_plays WHERE did='a');
  ASSERT (SELECT track='stable' FROM teal_listens WHERE did='a');
END $$;
\ir migrate/switch.sql
INSERT INTO teal_listens (did,rkey,stable,played_at,track) VALUES
  ('a','1',false,3,'late alpha'), ('c','4',true,4,'third'), ('c','4',true,4,'third');
DELETE FROM teal_listens WHERE did='a' AND rkey='1' AND uri='at://a/fm.teal.alpha.feed.play/1';
DELETE FROM teal_listens WHERE did='b' AND rkey='3';
\ir migrate/check.sql
\ir migrate/retire.sql
DO $$
BEGIN
  ASSERT (SELECT count(*)=2 FROM teal_play_facts);
  ASSERT (SELECT count(*)=1 FROM teal_listens WHERE track='stable' AND uri='at://a/fm.teal.feed.play/1');
  ASSERT (SELECT plays=0 FROM teal_user_stats WHERE did='b');
  ASSERT (SELECT plays=1 FROM teal_user_stats WHERE did='c');
  ASSERT (SELECT sum(plays)=2 FROM teal_user_stats);
  ASSERT to_regclass('teal_plays') IS NULL;
END $$;
RESET search_path;
DROP SCHEMA teal_storage_test CASCADE;
