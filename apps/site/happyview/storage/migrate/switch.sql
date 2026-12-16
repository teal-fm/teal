-- Run only after all live scripts use teal_listens. Let readers continue
-- while switching writes and the counter together.
BEGIN;
SET LOCAL lock_timeout='2s';
LOCK TABLE teal_listens, teal_plays IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT FROM teal_pending) OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='teal_plays'::regclass
      AND tgfoid='teal_mirror_play()'::regprocedure AND tgenabled='O'
  ) OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='teal_listens'::regclass
      AND tgfoid='teal_write_legacy()'::regprocedure AND tgenabled='O'
  ) THEN RAISE EXCEPTION 'Migration is not ready'; END IF;
END $$;
\ir ../activate.sql
-- Reject any out-of-date script instead of accepting divergent writes.
CREATE FUNCTION teal_retired_writer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Legacy projection retired. Refresh HappyView scripts';
END $$;
CREATE TRIGGER teal_retired BEFORE INSERT OR UPDATE OR DELETE ON teal_plays
  FOR EACH STATEMENT EXECUTE FUNCTION teal_retired_writer();
COMMIT;
