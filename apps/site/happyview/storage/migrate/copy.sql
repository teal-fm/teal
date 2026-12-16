-- One MVCC snapshot, bounded batches of heap pages. Compare every returned
-- row with its original, including the reconstructed URI and UTC timestamp.
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL work_mem = '48MB';
SET LOCAL max_parallel_workers_per_gather = 0;
SET LOCAL effective_io_concurrency = 4;
SET LOCAL TIME ZONE 'UTC';
DO $$
DECLARE
  pages integer := pg_relation_size('teal_plays') / current_setting('block_size')::int;
  copied bigint := 0;
  n integer;
  bad integer;
BEGIN
  IF EXISTS (SELECT FROM teal_play_facts) OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='teal_plays'::regclass
      AND tgname='teal_capture' AND tgenabled='O'
  ) THEN RAISE EXCEPTION 'Require empty destination and active capture'; END IF;

  INSERT INTO teal_listeners(did) SELECT did FROM teal_user_stats ON CONFLICT DO NOTHING;
  FOR page IN 0..pages BY 1024 LOOP
    WITH src AS MATERIALIZED (
      SELECT * FROM teal_plays
      WHERE ctid >= format('(%s,0)',page)::tid AND ctid < format('(%s,0)',page+1024)::tid
    ), added AS (
      INSERT INTO teal_play_facts
      SELECT extract(epoch FROM s.played_at::timestamptz)::bigint, l.id, s.stable,
             s.rkey, s.track, s.artist, s.release_name, s.release_mbid
      FROM src s LEFT JOIN teal_listeners l ON l.did=s.did
      RETURNING *
    ), restored AS (
      SELECT l.did, p.rkey,
             'at://' || l.did || CASE WHEN p.stable THEN '/fm.teal.feed.play/'
               ELSE '/fm.teal.alpha.feed.play/' END || p.rkey AS uri,
             p.stable, to_char(to_timestamp(p.played_at), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS played_at,
             p.track, p.artist, p.release_name, p.release_mbid
      FROM added p JOIN teal_listeners l ON l.id=p.listener_id
    )
    SELECT count(*), count(*) FILTER (WHERE
      (s.uri,s.stable,s.played_at,s.track,s.artist,s.release_name,s.release_mbid)
      IS DISTINCT FROM (r.uri,r.stable,r.played_at,r.track,r.artist,r.release_name,r.release_mbid)
      OR r.did IS NULL OR s.did IS NULL)
    INTO n,bad FROM src s FULL JOIN restored r USING(did,rkey);
    IF bad <> 0 THEN RAISE EXCEPTION '% mismatches at page %',bad,page; END IF;
    copied := copied + n;
    IF page % 65536 = 0 THEN RAISE NOTICE '% verified through page %',copied,page; END IF;
  END LOOP;
  IF copied <> (SELECT count(*) FROM teal_plays) OR copied <> (SELECT count(*) FROM teal_play_facts)
  THEN RAISE EXCEPTION 'Snapshot counts disagree'; END IF;
  RAISE NOTICE 'Verified all % rows', copied;
END $$;
COMMIT;
