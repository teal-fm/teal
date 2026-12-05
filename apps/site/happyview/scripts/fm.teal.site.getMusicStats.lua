function handle()
  if not str(params.artist) then
    return refuse("InvalidRequest", "artist is required")
  end
  local period = period_of(params.period, "all")
  local top = " LIMIT " .. clamp(params.limit, 1, 50, 10)

  return with_schema(function()
    -- Names as most listeners' clients write them. mode() skips NULLs.
    local all_args, bind_all = new_params()
    local about = db.raw(
      [[SELECT count(*) AS plays,
          mode() WITHIN GROUP (ORDER BY p.artist) AS artist,
          mode() WITHIN GROUP (ORDER BY p.track) AS track,
          mode() WITHIN GROUP (ORDER BY p.release_name) AS release_name,
          mode() WITHIN GROUP (ORDER BY p.release_mbid) AS release_mbid
        FROM teal_plays p WHERE true]] .. music_filter(params, bind_all) .. period_filter("all", bind_all),
      all_args
    )[1] or {}

    local args, bind = new_params()
    local plays = " FROM teal_plays p WHERE true" .. music_filter(params, bind) .. period_filter(period, bind)

    local totals = db.raw("SELECT count(*) AS plays, count(DISTINCT p.did) AS listeners" .. plays, args)[1] or {}

    -- Ties go to whoever listened first, as for top-listener badges.
    local listeners = db.raw(
      "SELECT p.did, count(*) AS plays" .. plays
        .. " GROUP BY p.did ORDER BY plays DESC, min(p.played_at), p.did" .. top,
      args
    )

    local tracks, releases = {}, {}
    if not str(params.track) then
      tracks = db.raw(
        [[SELECT mode() WITHIN GROUP (ORDER BY p.track) AS "trackName", max(p.artist) AS artist,
            max(p.release_mbid) AS "releaseMbId", count(*) AS plays, count(DISTINCT p.did) AS listeners]]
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

    return {
      period = period,
      artist = about.artist,
      trackName = str(params.track) and about.track or nil,
      releaseName = (str(params.track) or str(params.release)) and about.release_name or nil,
      releaseMbId = about.release_mbid,
      totalPlays = about.plays or 0,
      plays = totals.plays or 0,
      listenerCount = totals.listeners or 0,
      listeners = listeners,
      tracks = tracks,
      releases = releases,
    }
  end)
end
