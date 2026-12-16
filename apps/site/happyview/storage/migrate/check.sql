-- One statement snapshot. Check every account including ones with no plays.
DO $$
DECLARE
  mismatches integer;
BEGIN
  IF EXISTS (SELECT FROM teal_pending) OR
     (SELECT count(*) FROM pg_index WHERE indrelid='teal_play_facts'::regclass
         AND indisvalid AND indisready) < 6
  THEN RAISE EXCEPTION 'Incomplete replay or indexes'; END IF;

  WITH counts AS (
    SELECT listener_id, count(*) AS n FROM teal_play_facts GROUP BY listener_id
  ), actual AS (
    SELECT l.did, c.n FROM counts c JOIN teal_listeners l ON l.id=c.listener_id
  )
  SELECT count(*) INTO mismatches FROM actual a FULL JOIN teal_user_stats s USING (did)
  WHERE coalesce(a.n,0) <> coalesce(s.plays,0);
  IF mismatches <> 0 THEN RAISE EXCEPTION '% account count mismatches',mismatches; END IF;
END $$;
