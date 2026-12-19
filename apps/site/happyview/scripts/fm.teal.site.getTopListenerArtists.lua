-- The artists an account is the all-time #1 listener of, most popular first.
--
-- Finding every artist's #1 listener scans every play, so it's done for all
-- artists at once into teal_top_listeners and served from there, however old,
-- marked `stale` past MAX_AGE. A stale answer prompts the site to call again
-- with refresh=true in the background, and that call rebuilds the table, as
-- for the leaderboards.
-- Each rebuild reads every play (about 16 s and gigabytes of temp files at
-- 13M plays), and who tops an artist barely moves in a day.
local MAX_AGE = 86400
local KEY = "top-listeners"

-- Being the only one, or one of two, to play an artist isn't much of a
-- distinction, so smaller audiences don't count.
local MIN_LISTENERS = 3

-- A song or two from a radio station or a playlist running in the background
-- isn't much of a claim on an artist, so the #1 listener needs at least this
-- many plays. Half an album still counts.
local MIN_PLAYS = 5

-- One statement, so readers never see the table half rebuilt. Names group in
-- any case, as on artist pages, and show as most plays write them. Ties go to
-- whoever listened first.
-- The scan can outlive a five-minute lease. Take a nonblocking transaction
-- lock and publish the cache timestamp in the same statement as the results.
-- An interrupted refresh either commits both or leaves the old board intact.
local function try_rebuild()
  local started = os.time()
  return db.raw([[
    WITH claimed AS (
      INSERT INTO teal_site_cache (key, value, computed_at)
      SELECT $3, $4, $5 WHERE pg_try_advisory_xact_lock(hashtextextended($3, 0))
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at
      WHERE teal_site_cache.computed_at < $6
      RETURNING value
    ), spelled AS (
      SELECT p.artist, p.listener_id, count(*) AS plays, min(p.played_at) AS first
      FROM teal_play_facts p
      WHERE EXISTS (SELECT FROM claimed) AND p.artist IS NOT NULL AND p.played_at <= $1
      GROUP BY p.artist, p.listener_id
    ), per AS (
      SELECT lower(artist) AS key, listener_id, sum(plays) AS plays, min(first) AS first
      FROM spelled GROUP BY 1, 2
    ), ranked AS (
      SELECT key, l.did, plays,
        row_number() OVER (PARTITION BY key ORDER BY plays DESC, first, l.did) AS rank,
        count(*) OVER (PARTITION BY key) AS listeners,
        sum(plays) OVER (PARTITION BY key) AS total
      FROM per JOIN teal_listeners l ON l.id = per.listener_id
    ), names AS (
      SELECT DISTINCT ON (key) key, artist
      FROM (SELECT lower(artist) AS key, artist, sum(plays) AS plays FROM spelled GROUP BY 1, 2) s
      ORDER BY key, plays DESC, artist
    ), fresh AS (
      SELECT r.key, n.artist, r.did, r.plays::integer AS plays,
        r.listeners::integer AS listeners, r.total::integer AS total
      FROM ranked r JOIN names n USING (key)
      WHERE r.rank = 1 AND r.listeners >= $2 AND r.plays >= $7
    ), gone AS (
      DELETE FROM teal_top_listeners t
      WHERE EXISTS (SELECT FROM claimed)
        AND NOT EXISTS (SELECT 1 FROM fresh f WHERE f.key = t.artist_key)
    ), saved AS (
      INSERT INTO teal_top_listeners (artist_key, artist, did, plays, listeners, total_plays)
      SELECT key, artist, did, plays, listeners, total FROM fresh
      ON CONFLICT (artist_key) DO UPDATE SET
        artist = EXCLUDED.artist, did = EXCLUDED.did, plays = EXCLUDED.plays,
        listeners = EXCLUDED.listeners, total_plays = EXCLUDED.total_plays
      WHERE (teal_top_listeners.artist, teal_top_listeners.did, teal_top_listeners.plays,
          teal_top_listeners.listeners, teal_top_listeners.total_plays)
        IS DISTINCT FROM (EXCLUDED.artist, EXCLUDED.did, EXCLUDED.plays,
          EXCLUDED.listeners, EXCLUDED.total_plays)
    )
    SELECT value FROM claimed
  ]], { started + 600, MIN_LISTENERS, KEY, now(), started, started - MAX_AGE, MIN_PLAYS })[1]
end

function handle()
  local actor = str(params.did)
  if not actor then
    return { error = "InvalidRequest", message = "did is required" }
  end
  local limit = clamp(params.limit, 1, 1000, 3)
  local refresh = params.refresh == true or params.refresh == "true" or params.refresh == "1"

  return with_schema(function()
    local built = db.raw(
      "SELECT value, computed_at FROM teal_site_cache WHERE key = $1",
      { KEY }
    )[1]
    local stale = built == nil
      or (tonumber(built.computed_at) or 0) < os.time() - MAX_AGE

    -- Only a table that was never built is built while someone waits.
    if built == nil or (stale and refresh) then
      local updated = try_rebuild()
      if updated then
        built = updated
        stale = false
      end
    end

    local total = db.raw(
      "SELECT count(*) AS n FROM teal_top_listeners WHERE did = $1",
      { actor }
    )[1]
    local artists = db.raw(
      [[SELECT artist AS name, plays, listeners, total_plays AS "totalPlays"
        FROM teal_top_listeners WHERE did = $1
        ORDER BY listeners DESC, total_plays DESC, artist
        LIMIT ]] .. limit,
      { actor }
    )

    return {
      did = actor,
      count = total and total.n or 0,
      artists = artists,
      computedAt = built and str(built.value) or nil,
      stale = stale,
    }
  end)
end
