-- Keep the active projection authoritative until the switch. Record the
-- identity of every row touched during the snapshot and index builds.
BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE TABLE teal_pending (did text, rkey text, PRIMARY KEY (did, rkey));
CREATE FUNCTION teal_capture_play() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.did, OLD.rkey) <> (NEW.did, NEW.rkey) THEN
    INSERT INTO teal_pending VALUES (OLD.did,OLD.rkey) ON CONFLICT DO NOTHING;
  END IF;
  INSERT INTO teal_pending VALUES (coalesce(NEW.did, OLD.did), coalesce(NEW.rkey, OLD.rkey))
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER teal_capture AFTER INSERT OR UPDATE OR DELETE ON teal_plays
FOR EACH ROW EXECUTE FUNCTION teal_capture_play();
COMMIT;
