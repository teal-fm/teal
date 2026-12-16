-- Install on the original table while its counter remains authoritative.
CREATE FUNCTION teal_mirror_play() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND
      (OLD.did,OLD.rkey,OLD.stable) IS DISTINCT FROM (NEW.did,NEW.rkey,NEW.stable)) THEN
    DELETE FROM teal_play_facts WHERE listener_id=(SELECT id FROM teal_listeners WHERE did=OLD.did)
      AND rkey=OLD.rkey;
  END IF;
  IF TG_OP<>'DELETE' THEN
    PERFORM teal_put(NEW.did,NEW.rkey,NEW.stable,extract(epoch FROM NEW.played_at::timestamptz)::bigint,
                     NEW.track,NEW.artist,NEW.release_name,NEW.release_mbid);
  END IF;
  RETURN NULL;
END $$;

-- Until activation, new and old scripts both write to the original table.
CREATE FUNCTION teal_write_legacy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM teal_plays WHERE did=OLD.did AND rkey=OLD.rkey AND uri=OLD.uri;
    RETURN OLD;
  END IF;
  INSERT INTO teal_plays AS p (did,rkey,uri,stable,played_at,track,artist,release_name,release_mbid)
    VALUES (NEW.did,NEW.rkey,NEW.uri,NEW.stable,
            to_char(to_timestamp(NEW.played_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            NEW.track,NEW.artist,NEW.release_name,NEW.release_mbid)
    ON CONFLICT (did,rkey) DO UPDATE SET uri=EXCLUDED.uri,stable=EXCLUDED.stable,
      played_at=EXCLUDED.played_at,track=EXCLUDED.track,artist=EXCLUDED.artist,
      release_name=EXCLUDED.release_name,release_mbid=EXCLUDED.release_mbid
    WHERE (NOT p.stable OR EXCLUDED.stable) AND p.* IS DISTINCT FROM EXCLUDED.*;
  RETURN NEW;
END $$;

BEGIN;
SET LOCAL lock_timeout='2s';
CREATE TRIGGER teal_route INSTEAD OF INSERT OR DELETE ON teal_listens
  FOR EACH ROW EXECUTE FUNCTION teal_write_legacy();
CREATE OR REPLACE TRIGGER teal_capture AFTER INSERT OR UPDATE OR DELETE ON teal_plays
  FOR EACH ROW EXECUTE FUNCTION teal_mirror_play();
COMMIT;
