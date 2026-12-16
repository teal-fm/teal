-- Leaderboards scan every play in the period (all time takes seconds at
-- millions of plays), so they're served from teal_site_cache however old,
-- marked `stale` past MAX_AGE. A stale answer prompts the site to call again
-- with refresh=true in the background, and that call rebuilds the board.
-- Only a board that was never built is computed while someone waits.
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

function handle()
  local period = period_of(params.period, "week")
  local limit = clamp(params.limit, 1, 50, 10)
  local key = "leaderboard:" .. period .. ":" .. limit
  local refresh = params.refresh == true or params.refresh == "true" or params.refresh == "1"

  return with_schema(function()
    local cached = db.raw(
      "SELECT value, computed_at FROM teal_site_cache WHERE key = $1",
      { key }
    )[1]
    if cached then
      local stale = (tonumber(cached.computed_at) or 0) < os.time() - MAX_AGE[period]
      if not (stale and refresh and claim(key)) then
        local result = json.decode(cached.value)
        result.stale = stale
        return result
      end
    end

    local ok, result = pcall(compute, period, limit)
    if cached then release(key) end
    if not ok then error(result, 0) end
    save(key, result)
    result.stale = false
    return result
  end)
end
