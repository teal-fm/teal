-- album_rows' plays as the album ranking groups them, a row per album.
local BY_ALBUM = " FROM credited GROUP BY album, lower(label)"

-- Takes count(*) OVER (), the length of the whole ranking, off a page of it.
local function take_total(rows)
  local total = rows[1] and rows[1].total or 0
  for _, row in ipairs(rows) do row.total = nil end
  return total
end

local function save_counts(actor, counts)
  db.raw(
    [[INSERT INTO teal_site_cache (key, value, computed_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at]],
    { "actor-counts:" .. actor, json.encode(counts), os.time() }
  )
end

-- The lengths of the all-time rankings. Counting reads every play the actor
-- has, so the answer is kept as long as a music page.
local function all_time_counts(actor)
  local cached = db.raw(
    "SELECT value FROM teal_site_cache WHERE key = $1 AND computed_at >= $2",
    { "actor-counts:" .. actor, os.time() - MUSIC_MAX_AGE }
  )[1]
  if cached then return json.decode(cached.value) end

  local args, bind = new_params()
  local ever = " FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = "
    .. bind(actor) .. ")" .. period_filter("all", bind)
  local counts = db.raw(
    "SELECT count(DISTINCT artist) AS artists, count(*) AS tracks FROM (SELECT p.track, p.artist"
      .. ever .. " GROUP BY p.track, p.artist) t",
    args
  )[1]
  counts.releases = db.raw(
    album_rows(ever, true) .. " SELECT count(*) AS n FROM (SELECT 1" .. BY_ALBUM .. ") a",
    args
  )[1].n
  save_counts(actor, counts)
  return counts
end

function handle()
  local actor = str(params.did)
  if not actor then
    return { error = "InvalidRequest", message = "did is required" }
  end
  -- since and until replace the period, and only one of the three rankings is
  -- worked out when `only` names it.
  local ranged = params.since ~= nil or params["until"] ~= nil
  local period = ranged and "all" or period_of(params.period, "month")
  local only = str(params.only)
  if only and only ~= "artists" and only ~= "tracks" and only ~= "releases" then
    return refuse("InvalidRequest", "only must be artists, tracks or releases.")
  end
  local function wanted(ranking) return not only or only == ranking end
  local offset = clamp(params.offset, 0, 1000000, 0)
  local top = " LIMIT " .. clamp(params.limit, 1, 50, 10) .. " OFFSET " .. offset
  -- Only the first page carries counts; "Load more" already has them.
  local first = offset == 0
  local total_column = first and ", count(*) OVER () AS total" or ""

  return with_schema(function()
    local total = db.raw("SELECT plays FROM teal_user_stats WHERE did = $1", { actor })[1]

    local args, bind = new_params()
    local mine = " FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = "
      .. bind(actor) .. ")" .. period_filter(period, bind)
    local range, refused = range_filter(params, bind)
    if not range then return refused end
    mine = mine .. range

    local plays = db.raw("SELECT count(*) AS plays" .. mine, args)[1]

    local artists = wanted("artists") and db.raw(
      "SELECT p.artist AS name, count(*) AS plays" .. total_column .. mine
        .. " AND p.artist IS NOT NULL GROUP BY p.artist ORDER BY plays DESC, p.artist" .. top,
      args
    ) or {}

    local tracks = wanted("tracks") and db.raw(
      [[SELECT p.track AS "trackName", p.artist, max(p.release_mbid) AS "releaseMbId", count(*) AS plays]]
        .. total_column .. mine .. " GROUP BY p.track, p.artist ORDER BY plays DESC, p.track, p.artist" .. top,
      args
    ) or {}

    local releases = wanted("releases") and db.raw(
      album_rows(mine, true) .. [[
      SELECT (array_agg(release_name ORDER BY plays DESC, release_name))[1] AS "releaseName",
        (array_agg(label ORDER BY plays DESC, label))[1] AS artist,
        (array_agg(cover ORDER BY plays DESC, cover) FILTER (WHERE cover IS NOT NULL))[1] AS "releaseMbId",
        CASE WHEN bool_and(key <> lower(label)) THEN 1 END AS "creditOnly",
        sum(plays)::bigint AS plays]] .. total_column .. BY_ALBUM
        .. " ORDER BY plays DESC, album, lower(label)" .. top,
      args
    ) or {}
    for _, release in ipairs(releases) do
      release.creditOnly = tonumber(release.creditOnly) == 1 or nil
    end

    local counts, ever = {}, {}
    if first and not only then
      counts = { artists = take_total(artists), tracks = take_total(tracks), releases = take_total(releases) }
      if ranged then
        -- All-time counts would be slow to work out, and aren't about this range.
        ever = {}
      elseif period == "all" then
        ever = counts
        if total then save_counts(actor, counts) end
      else
        ever = total and all_time_counts(actor) or { artists = 0, tracks = 0, releases = 0 }
      end
    end

    return {
      did = actor,
      period = period,
      since = params.since,
      ["until"] = params["until"],
      totalPlays = total and total.plays or 0,
      totalArtists = ever.artists,
      totalTracks = ever.tracks,
      totalReleases = ever.releases,
      plays = plays and plays.plays or 0,
      artistCount = counts.artists,
      trackCount = counts.tracks,
      releaseCount = counts.releases,
      artists = artists,
      tracks = tracks,
      releases = releases,
      pendingReleases = pending_releases(),
    }
  end)
end
