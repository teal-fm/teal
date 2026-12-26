-- Artist, track and album pages are crawled one after another, and each
-- page's stats read every play of the artist, so answers are kept in
-- teal_site_cache for MUSIC_MAX_AGE. Expired entries are swept now and then.

local function compute(period, top, offset)
  -- Names as most listeners' clients write them. mode() skips NULLs. Each one
  -- sorts every play, so only ask for the names this page has.
  local names = ""
  if str(params.track) then
    names = names .. " mode() WITHIN GROUP (ORDER BY p.track) AS track,"
  end
  if str(params.track) or str(params.release) then
    names = names .. " mode() WITHIN GROUP (ORDER BY p.release_name) AS release_name,"
  end
  local all_args, bind_all = new_params()
  local about = db.raw(
    "SELECT count(*) AS plays," .. names .. [[
        mode() WITHIN GROUP (ORDER BY p.artist) AS artist,
        mode() WITHIN GROUP (ORDER BY p.release_mbid) AS release_mbid
      FROM teal_play_facts p WHERE true]] .. music_filter(params, bind_all) .. period_filter("all", bind_all),
    all_args
  )[1] or {}

  local args, bind = new_params()
  local plays = " FROM teal_play_facts p WHERE true" .. music_filter(params, bind) .. period_filter(period, bind)

  -- Every listener's count, which also gives the totals. Ties go to whoever
  -- listened first, as for top-listener badges.
  local per_did = db.raw(
    "SELECT l.did, s.plays FROM (SELECT p.listener_id, count(*) AS plays, min(p.played_at) AS first" .. plays
      .. " GROUP BY p.listener_id) s JOIN teal_listeners l ON l.id = s.listener_id"
      .. " ORDER BY s.plays DESC, s.first, l.did",
    args
  )
  local limit = tonumber(string.match(top, "%d+")) or 10
  local total, listeners = 0, {}
  for i, row in ipairs(per_did) do
    total = total + (tonumber(row.plays) or 0)
    if i > offset and i <= offset + limit then table.insert(listeners, row) end
  end

  local tracks, releases = {}, {}
  if not str(params.track) then
    tracks = db.raw(
      [[SELECT mode() WITHIN GROUP (ORDER BY p.track) AS "trackName", mode() WITHIN GROUP (ORDER BY p.artist) AS artist,
          max(p.release_mbid) AS "releaseMbId", count(*) AS plays, count(DISTINCT p.listener_id) AS listeners]]
        .. plays .. " GROUP BY lower(p.track) ORDER BY plays DESC, lower(p.track)" .. top,
      args
    )
    if not str(params.release) then
      releases = db.raw(
        [[SELECT mode() WITHIN GROUP (ORDER BY p.release_name) AS "releaseName", max(p.artist) AS artist,
            max(p.release_mbid) AS "releaseMbId", count(*) AS plays]]
          .. plays .. " AND p.release_name IS NOT NULL GROUP BY lower(p.release_name)"
          .. " ORDER BY plays DESC, lower(p.release_name)" .. top,
        args
      )
    end
  end

  local album = str(params.release) and not str(params.track)
    and album_of(params.artist, params.release) or {}

  return {
    period = period,
    pendingReleases = str(params.release) and pending_releases() or nil,
    artist = album.artist or about.artist,
    creditOnly = album.creditOnly or nil,
    trackName = str(params.track) and about.track or nil,
    releaseName = (str(params.track) or str(params.release)) and about.release_name or nil,
    releaseMbId = about.release_mbid,
    totalPlays = about.plays or 0,
    plays = total,
    listenerCount = #per_did,
    listeners = toarray(listeners),
    tracks = tracks,
    releases = releases,
  }
end

local function cache_key(period, limit, offset)
  local function part(value)
    return string.lower(str(value) or "")
  end
  -- \31 (unit separator) can't appear in a name the way "|" or ":" can.
  return "music:" .. table.concat(
    { period, limit, offset, part(params.artist), part(params.track), part(params.release) },
    "\31"
  )
end

function handle()
  if not str(params.artist) then
    return refuse("InvalidRequest", "artist is required")
  end
  local period = period_of(params.period, "all")
  local limit = clamp(params.limit, 1, 50, 10)
  local offset = clamp(params.offset, 0, 1000000, 0)
  local key = cache_key(period, limit, offset)

  return with_schema(function()
    local fresh_after = os.time() - MUSIC_MAX_AGE
    local cached = db.raw(
      "SELECT value FROM teal_site_cache WHERE key = $1 AND computed_at >= $2",
      { key, fresh_after }
    )[1]
    if cached then return json.decode(cached.value) end

    local result = compute(period, " LIMIT " .. limit .. " OFFSET " .. offset, offset)
    -- Nothing played yet is a 404, and the first play should end it.
    if result.totalPlays == 0 then return result end
    db.raw(
      [[INSERT INTO teal_site_cache (key, value, computed_at) VALUES ($1, $2, $3)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at]],
      { key, json.encode(result), os.time() }
    )
    if math.random and math.random(100) == 1 then
      db.raw(
        "DELETE FROM teal_site_cache WHERE key LIKE 'music:%' AND computed_at < $1",
        { fresh_after }
      )
    end
    return result
  end)
end
