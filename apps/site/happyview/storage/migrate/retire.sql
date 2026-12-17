-- After verifying live counts and reads on the new projection.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $$
BEGIN
  IF EXISTS (SELECT FROM teal_pending) OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='teal_plays'::regclass
      AND tgfoid='teal_retired_writer()'::regprocedure AND tgenabled='O'
  ) OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='teal_listens'::regclass
      AND tgfoid='teal_write_listen()'::regprocedure AND tgenabled='O'
  ) OR NOT EXISTS (
    SELECT FROM pg_trigger WHERE tgrelid='teal_play_facts'::regclass
      AND tgfoid='teal_count_facts()'::regprocedure AND tgenabled='O'
  ) THEN RAISE EXCEPTION 'Cutover not complete'; END IF;
END $$;
DROP PROCEDURE teal_replay();
DROP TABLE teal_plays;
DROP TABLE teal_pending;
DROP FUNCTION teal_retired_writer(),teal_capture_play(),teal_mirror_play(),teal_write_legacy(),teal_count_plays();
COMMIT;
