-- album_rows' plays as the album ranking groups them, a row per album.
local BY_ALBUM = " FROM credited GROUP BY album, lower(label)"

-- Takes count(*) OVER (), the length of the whole ranking, off a page of it.
local function take_total(rows)
  local total = rows[1] and rows[1].total or 0
  for _, row in ipairs(rows) do row.total = nil end
  return total
end

-- How long the artist and track counts can be reused, however often that happens.
local REUSE_MAX_AGE = 86400
-- Raise this when what they count changes, or after running scripts that didn't
-- mark edits (see index_play), so older ones aren't reused.
local COUNTS_VERSION = 1

-- `stats` is the actor's teal_user_stats row as it was before counting: a play
-- that lands meanwhile leaves the counts under a revision that's already gone.
local function save_counts(actor, counts, stats, counted_at)
  db.raw(
    [[INSERT INTO teal_site_cache (key, value, computed_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at]],
    { "actor-counts:" .. actor, json.encode({
      artists = counts.artists, tracks = counts.tracks, releases = counts.releases,
      version = COUNTS_VERSION, revision = stats.revision, countedAt = counted_at or os.time(),
    }), os.time() }
  )
end

-- The lengths of the all-time rankings. Counting reads every play the actor
-- has, so the answer is kept as long as a music page. After that, the artists
-- and tracks are only counted again if a play was added, changed or deleted, or
-- one stamped in the future may have come due. Albums also depend on other
-- people's plays and on MusicBrainz, so they always are.
local function all_time_counts(actor, stats)
  local cached = db.raw(
    [[SELECT value, computed_at, EXISTS (
        SELECT FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = $2)
          AND p.played_at > c.computed_at
      )::integer AS ahead FROM teal_site_cache c WHERE key = $1]],
    { "actor-counts:" .. actor, actor }
  )[1]
  local saved = cached and json.decode(cached.value)
  if saved and tonumber(cached.computed_at) >= os.time() - MUSIC_MAX_AGE then return saved end

  local args, bind = new_params()
  local ever = " FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = "
    .. bind(actor) .. ")" .. period_filter("all", bind)
  local counts, counted_at
  if saved and saved.version == COUNTS_VERSION and saved.revision == stats.revision
    and saved.countedAt >= os.time() - REUSE_MAX_AGE and tonumber(cached.ahead) == 0 then
    counts, counted_at = saved, saved.countedAt
  else
    counts = db.raw(
      "SELECT count(DISTINCT artist) AS artists, count(*) AS tracks FROM ("
        .. "SELECT DISTINCT lower(track) AS track, lower(artist) AS artist"
        .. " FROM (SELECT p.track, p.artist" .. ever .. " GROUP BY p.track, p.artist) s) t",
      args
    )[1]
  end
  counts.releases = db.raw(
    album_rows(ever, true) .. " SELECT count(*) AS n FROM (SELECT 1" .. BY_ALBUM .. ") a",
    args
  )[1].n
  save_counts(actor, counts, stats, counted_at)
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
  -- An artist has tracks and albums, an album has tracks, and a track only has
  -- its plays.
  local music = library_music(params)
  local ranked = not music and { artists = true, tracks = true, releases = true }
    or { tracks = not music.track, releases = not music.track and not music.release }
  local function wanted(ranking) return ranked[ranking] and (not only or only == ranking) end
  local offset = clamp(params.offset, 0, 1000000, 0)
  local top = " LIMIT " .. clamp(params.limit, 1, 50, 10) .. " OFFSET " .. offset
  -- Only the first page carries counts; "Load more" already has them.
  local first = offset == 0
  local total_column = first and ", count(*) OVER () AS total" or ""

  return with_schema(function()
    -- xmin changes with every write to the row, so it's the revision of their plays.
    local total = db.raw("SELECT plays, xmin::text AS revision FROM teal_user_stats WHERE did = $1", { actor })[1]

    local args, bind = new_params()
    local mine, refused = actor_plays(params, period, bind)
    if not mine then return refused end
    local filter, album = library_filter(params, period, bind)
    mine = mine .. filter

    local plays = db.raw("SELECT count(*) AS plays" .. mine, args)[1]

    -- Names in any case are the same music, under the spelling played most.
    -- Counting each spelling first leaves far fewer names to lowercase.
    local artists = wanted("artists") and db.raw(
      [[SELECT (array_agg(artist ORDER BY plays DESC, artist))[1] AS name, sum(plays)::bigint AS plays]]
        .. total_column .. " FROM (SELECT p.artist, count(*) AS plays" .. mine
        .. " AND p.artist IS NOT NULL GROUP BY p.artist) s GROUP BY lower(artist) ORDER BY plays DESC, lower(artist)" .. top,
      args
    ) or {}

    local tracks = wanted("tracks") and db.raw(
      [[SELECT (array_agg(track ORDER BY plays DESC, track))[1] AS "trackName",
          (array_agg(artist ORDER BY plays DESC, artist))[1] AS artist,
          max(cover) AS "releaseMbId", sum(plays)::bigint AS plays]] .. total_column
        .. " FROM (SELECT p.track, p.artist, max(p.release_mbid) AS cover, count(*) AS plays" .. mine
        .. " GROUP BY p.track, p.artist) s GROUP BY lower(track), lower(artist)"
        .. " ORDER BY plays DESC, lower(track), lower(artist)" .. top,
      args
    ) or {}

    -- An artist's albums are the ones by them in the whole library, with every
    -- play of each, whoever the track is by. An album by "A & B" is also A's, but
    -- a compilation isn't.
    local album_args, bind_album = new_params()
    local library, theirs = actor_plays(params, period, bind_album), ""
    if music then
      local name = "lower(" .. bind_album(plain(music.artist)) .. ")"
      theirs = " HAVING lower(label) = " .. name .. " OR lower(label) <> 'various artists'"
        .. " AND bool_or(key = " .. name .. " AND NOT pooled)"
    end
    local releases = wanted("releases") and db.raw(
      album_rows(library, true) .. [[
      SELECT (array_agg(release_name ORDER BY plays DESC, release_name))[1] AS "releaseName",
        (array_agg(label ORDER BY plays DESC, label))[1] AS artist,
        (array_agg(cover ORDER BY plays DESC, cover) FILTER (WHERE cover IS NOT NULL))[1] AS "releaseMbId",
        CASE WHEN bool_and(key <> lower(label)) THEN 1 END AS "creditOnly",
        sum(plays)::bigint AS plays]] .. total_column .. BY_ALBUM .. theirs
        .. " ORDER BY plays DESC, album, lower(label)" .. top,
      album_args
    ) or {}
    for _, release in ipairs(releases) do
      release.creditOnly = tonumber(release.creditOnly) == 1 or nil
    end

    -- The music's names and cover, from every play the account has of it, so they
    -- stay the same whatever the range.
    local about
    if music and first and not only then
      local all_args, bind_all = new_params()
      about = db.raw(
        [[SELECT mode() WITHIN GROUP (ORDER BY p.artist) AS artist,
            mode() WITHIN GROUP (ORDER BY p.track) AS "trackName",
            mode() WITHIN GROUP (ORDER BY p.release_name) AS "releaseName",
            mode() WITHIN GROUP (ORDER BY p.release_mbid) AS "releaseMbId"]]
          .. actor_plays({ did = actor }, "all", bind_all)
          .. library_filter({ did = actor, artist = music.artist, track = music.track, release = music.release }, "all", bind_all),
        all_args
      )[1] or {}
      if not music.track then about.trackName = nil end
      if not music.release then about.releaseName = nil
      elseif not music.track then
        about.artist, about.creditOnly = album.artist, album.creditOnly
      end
    end

    local counts, ever = {}, {}
    if first and not only then
      -- nil for a ranking the music doesn't have.
      counts = {
        artists = ranked.artists and take_total(artists) or nil,
        tracks = ranked.tracks and take_total(tracks) or nil,
        releases = ranked.releases and take_total(releases) or nil,
      }
      if ranged or music then
        -- All-time counts would be slow to work out, and aren't about this.
        ever = {}
      elseif period == "all" then
        ever = counts
        if total then save_counts(actor, counts, total) end
      else
        ever = total and all_time_counts(actor, total) or { artists = 0, tracks = 0, releases = 0 }
      end
    end

    return {
      did = actor,
      period = period,
      since = params.since,
      ["until"] = params["until"],
      music = music,
      about = about,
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
