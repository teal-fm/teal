-- Called by live writes and by the migration. Mirror the stable-over-alpha
-- policy without rewriting rows when an edit echoes through the firehose.
CREATE OR REPLACE FUNCTION teal_put(
  owner_did text, record_key text, is_stable boolean, played_sec bigint,
  title text, performer text, album text, mbid text
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE actor integer;
BEGIN
  SELECT id INTO actor FROM teal_listeners WHERE did=owner_did;
  IF actor IS NULL THEN
    INSERT INTO teal_listeners(did) VALUES (owner_did)
      ON CONFLICT (did) DO UPDATE SET did=EXCLUDED.did RETURNING id INTO actor;
  END IF;
  INSERT INTO teal_play_facts AS f
    (played_at,listener_id,stable,rkey,track,artist,release_name,release_mbid)
  VALUES (played_sec,actor,is_stable,record_key,title,performer,album,mbid)
  ON CONFLICT (listener_id,rkey) DO UPDATE SET
    stable=EXCLUDED.stable, played_at=EXCLUDED.played_at, track=EXCLUDED.track,
    artist=EXCLUDED.artist, release_name=EXCLUDED.release_name, release_mbid=EXCLUDED.release_mbid
  WHERE (NOT f.stable OR EXCLUDED.stable) AND f.* IS DISTINCT FROM EXCLUDED.*;
END $$;
-- next
CREATE OR REPLACE FUNCTION teal_write_listen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    DELETE FROM teal_play_facts WHERE listener_id=OLD.listener_id
      AND rkey=OLD.rkey AND stable=OLD.stable;
    RETURN OLD;
  END IF;
  PERFORM teal_put(NEW.did,NEW.rkey,NEW.stable,NEW.played_at,NEW.track,
                   NEW.artist,NEW.release_name,NEW.release_mbid);
  RETURN NEW;
END $$;
-- next
CREATE OR REPLACE FUNCTION teal_count_facts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    INSERT INTO teal_user_stats AS s (did,plays)
      SELECT did,1 FROM teal_listeners WHERE id=NEW.listener_id
      ON CONFLICT (did) DO UPDATE SET plays=s.plays+1;
  ELSE
    UPDATE teal_user_stats SET plays=plays-1
      WHERE did=(SELECT did FROM teal_listeners WHERE id=OLD.listener_id);
  END IF;
  RETURN NULL;
END $$;
