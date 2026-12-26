-- Leaderboards scan every play in the period (all time takes seconds at
-- millions of plays), so they're served from teal_site_cache however old,
-- marked `stale` past MAX_AGE. A stale answer prompts the site to call again
-- with refresh=true in the background, and that call queues a job to rebuild the
-- board. The site can't wait for the rebuild itself: Cloudflare cancels calls
-- made after a response at 30 s, and HappyView drops the script with them.
-- Only a board that was never built is computed while someone waits.
-- sync.ts registers this script as the query and as the job's handler.
-- The long periods read most of the table (all time takes about 50 s at 13M
-- plays), so they rebuild rarely.
local MAX_AGE = { day = 120, week = 300, month = 3600, year = 21600, all = 86400 }

local function compute(period, limit)
  local args, bind = new_params()
  local plays = " FROM teal_play_facts p WHERE true" .. period_filter(period, bind)
  local top = " LIMIT " .. limit

  -- Every listener's count (there are only about a thousand), which also gives
  -- the totals. All time reads them from teal_user_stats instead of every play.
  local per_did
  if period == "all" then
    per_did = db.raw("SELECT did, plays FROM teal_user_stats WHERE plays > 0 ORDER BY plays DESC, did")
  else
    per_did = db.raw(
      "SELECT l.did, s.plays FROM (SELECT p.listener_id, count(*) AS plays" .. plays
        .. " GROUP BY p.listener_id) s JOIN teal_listeners l ON l.id = s.listener_id"
        .. " ORDER BY s.plays DESC, l.did",
      args
    )
  end
  local total, listeners = 0, {}
  for i, row in ipairs(per_did) do
    total = total + (tonumber(row.plays) or 0)
    if i <= limit then table.insert(listeners, row) end
  end

  -- Listeners are counted by grouping on (name, listener_id) first rather than with
  -- count(DISTINCT did), which sorts every play and spills to disk.
  local artists = db.raw(
    [[SELECT artist AS name, sum(n)::bigint AS plays, count(*) AS listeners FROM (
        SELECT p.artist, p.listener_id, count(*) AS n]] .. plays .. [[ AND p.artist IS NOT NULL
        GROUP BY p.artist, p.listener_id
      ) s GROUP BY artist ORDER BY plays DESC, artist]] .. top,
    args
  )

  local tracks = db.raw(
    [[SELECT track AS "trackName", artist, max(m) AS "releaseMbId", sum(n)::bigint AS plays,
        count(*) AS listeners FROM (
        SELECT p.track, p.artist, p.listener_id, count(*) AS n, max(p.release_mbid) AS m]] .. plays .. [[
        GROUP BY p.track, p.artist, p.listener_id
      ) s GROUP BY track, artist ORDER BY plays DESC, track]] .. top,
    args
  )

  return {
    period = period,
    plays = total,
    listenerCount = #per_did,
    listeners = toarray(listeners),
    artists = artists,
    tracks = tracks,
    computedAt = now(),
  }
end

local function save(key, result)
  db.raw(
    [[INSERT INTO teal_site_cache (key, value, computed_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at]],
    { key, json.encode(result), os.time() }
  )
end

-- Rebuilds a board and frees its lock, even when the rebuild fails.
local function rebuild(key, period, limit)
  local ok, result = pcall(function()
    local board = compute(period, limit)
    save(key, board)
    return board
  end)
  release(key)
  if not ok then error(result, 0) end
  return result
end

-- A job in flight longer than this means HappyView's job worker is stuck or busy.
local JOB_SECONDS = 900

-- Hands the rebuild to HappyView's job worker, or returns false for the caller
-- to do it. HappyView gives query scripts no jobs.create, but lets db.raw write to
-- its jobs table. The board's key is the job's ID, so a board has one row, which
-- is reused, and never two queued rebuilds at once. After a failed job the
-- caller takes one turn, so boards still move if jobs stop working altogether.
local function enqueue(key, period, limit)
  local ok, queued = pcall(function()
    if db.raw(
      "UPDATE happyview_jobs SET status = 'cancelled' WHERE id = $1 AND status = 'failed' RETURNING id",
      { key }
    )[1] then return false end
    local job_row = db.raw(
      [[INSERT INTO happyview_jobs (id, job_type, status, input, created_by, created_at)
        VALUES ($1, 'leaderboard', 'pending', $2, 'fm.teal.site.getLeaderboard', $3)
        ON CONFLICT (id) DO UPDATE SET status = 'pending', input = EXCLUDED.input,
          created_at = EXCLUDED.created_at, started_at = NULL, completed_at = NULL,
          result = NULL, error = NULL
        WHERE happyview_jobs.status NOT IN ('pending', 'running', 'pausing', 'cancelling')
        RETURNING id]],
      { key, json.encode({ period = period, limit = limit }), now() }
    )[1] or db.raw(
      "SELECT id FROM happyview_jobs WHERE id = $1 AND created_at > $2",
      { key, iso(os.time() - JOB_SECONDS) }
    )[1]
    return job_row ~= nil
  end)
  return ok and queued
end

function handle()
  local input = job and job.input or params
  local period = period_of(input.period, "week")
  local limit = clamp(input.limit, 1, 50, 10)
  local key = "leaderboard:" .. period .. ":" .. limit
  local refresh = input.refresh == true or input.refresh == "true" or input.refresh == "1"

  return with_schema(function()
    local cached = db.raw(
      "SELECT value, computed_at FROM teal_site_cache WHERE key = $1",
      { key }
    )[1]
    local stale = cached and (tonumber(cached.computed_at) or 0) < os.time() - MAX_AGE[period]

    if job then
      -- The board may have been rebuilt while this job waited its turn.
      if cached and not stale then release(key) else rebuild(key, period, limit) end
      return nil
    end

    if cached and not (stale and refresh and claim(key) and not enqueue(key, period, limit)) then
      local result = json.decode(cached.value)
      result.stale = stale
      return result
    end

    local result = rebuild(key, period, limit)
    result.stale = false
    return result
  end)
end
