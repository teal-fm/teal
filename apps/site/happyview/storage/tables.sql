-- Store each DID once. Keep record keys and music metadata verbatim.
CREATE TABLE IF NOT EXISTS teal_listeners (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  did text NOT NULL UNIQUE
);
-- next
CREATE TABLE IF NOT EXISTS teal_play_facts (
  played_at bigint NOT NULL,
  listener_id integer NOT NULL REFERENCES teal_listeners,
  stable boolean NOT NULL,
  rkey text NOT NULL,
  track text NOT NULL,
  artist text,
  release_name text,
  release_mbid text
) WITH (autovacuum_vacuum_insert_scale_factor=0.01,
        autovacuum_vacuum_insert_threshold=50000, autovacuum_analyze_scale_factor=0.02);
-- next
CREATE OR REPLACE VIEW teal_listens AS
SELECT l.did, p.rkey,
       'at://' || l.did || CASE WHEN p.stable THEN '/fm.teal.feed.play/'
         ELSE '/fm.teal.alpha.feed.play/' END || p.rkey AS uri,
       p.stable, p.played_at, p.track, p.artist, p.release_name, p.release_mbid, p.listener_id
FROM teal_play_facts p JOIN teal_listeners l ON l.id = p.listener_id;
