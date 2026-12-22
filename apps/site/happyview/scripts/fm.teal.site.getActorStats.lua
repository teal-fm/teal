function handle()
  local actor = str(params.did)
  if not actor then
    return { error = "InvalidRequest", message = "did is required" }
  end
  local period = period_of(params.period, "month")
  local top = " LIMIT " .. clamp(params.limit, 1, 50, 10)
    .. " OFFSET " .. clamp(params.offset, 0, 1000000, 0)

  return with_schema(function()
    local total = db.raw("SELECT plays FROM teal_user_stats WHERE did = $1", { actor })[1]

    local args, bind = new_params()
    local mine = " FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = "
      .. bind(actor) .. ")" .. period_filter(period, bind)

    local plays = db.raw("SELECT count(*) AS plays" .. mine, args)[1]

    local artists = db.raw(
      "SELECT p.artist AS name, count(*) AS plays" .. mine
        .. " AND p.artist IS NOT NULL GROUP BY p.artist ORDER BY plays DESC, p.artist" .. top,
      args
    )

    local tracks = db.raw(
      [[SELECT p.track AS "trackName", p.artist, max(p.release_mbid) AS "releaseMbId", count(*) AS plays]]
        .. mine .. " GROUP BY p.track, p.artist ORDER BY plays DESC, p.track, p.artist" .. top,
      args
    )

    local releases = db.raw(
      album_rows(mine, true) .. [[
      SELECT (array_agg(release_name ORDER BY plays DESC, release_name))[1] AS "releaseName",
        (array_agg(label ORDER BY plays DESC, label))[1] AS artist,
        (array_agg(cover ORDER BY plays DESC, cover) FILTER (WHERE cover IS NOT NULL))[1] AS "releaseMbId",
        CASE WHEN bool_and(key <> lower(label)) THEN 1 END AS "creditOnly",
        sum(plays)::bigint AS plays
      FROM credited GROUP BY album, lower(label) ORDER BY plays DESC, album, lower(label)]] .. top,
      args
    )
    for _, release in ipairs(releases) do
      release.creditOnly = tonumber(release.creditOnly) == 1 or nil
    end

    return {
      did = actor,
      period = period,
      totalPlays = total and total.plays or 0,
      plays = plays and plays.plays or 0,
      artists = artists,
      tracks = tracks,
      releases = releases,
      pendingReleases = pending_releases(),
    }
  end)
end
