-- The synchronous mirror is now active. Serialize each replay against
-- the original row. A concurrent create for an absent key must also
-- serialize, so take short writer locks per bounded batch.
CREATE OR REPLACE PROCEDURE teal_replay() LANGUAGE plpgsql AS $$
DECLARE
  k record;
  p teal_plays%ROWTYPE;
BEGIN
  LOOP
    LOCK TABLE teal_plays IN SHARE ROW EXCLUSIVE MODE;
    FOR k IN DELETE FROM teal_pending
      WHERE ctid IN (SELECT ctid FROM teal_pending LIMIT 50) RETURNING *
    LOOP
      SELECT * INTO p FROM teal_plays WHERE did=k.did AND rkey=k.rkey;
      DELETE FROM teal_play_facts WHERE listener_id=(SELECT id FROM teal_listeners WHERE did=k.did)
        AND rkey=k.rkey;
      IF p.did IS NOT NULL THEN
        PERFORM teal_put(p.did,p.rkey,p.stable,extract(epoch FROM p.played_at::timestamptz)::bigint,
                         p.track,p.artist,p.release_name,p.release_mbid);
      END IF;
      IF EXISTS (SELECT FROM teal_listens v WHERE v.did=k.did AND v.rkey=k.rkey
          AND (v.uri,v.stable,v.played_at,v.track,v.artist,v.release_name,v.release_mbid)
            IS DISTINCT FROM (p.uri,p.stable,extract(epoch FROM p.played_at::timestamptz)::bigint,
                              p.track,p.artist,p.release_name,p.release_mbid))
        OR (p.did IS NOT NULL AND NOT EXISTS (
          SELECT FROM teal_listens WHERE did=k.did AND rkey=k.rkey))
      THEN RAISE EXCEPTION 'Replay verification failed'; END IF;
    END LOOP;
    COMMIT;
    EXIT WHEN NOT EXISTS (SELECT FROM teal_pending);
    PERFORM pg_sleep(0.05);
  END LOOP;
END $$;
CALL teal_replay();
