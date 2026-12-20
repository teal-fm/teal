-- The cursor is "<played_at>|<rkey>" of the last play on the previous page.
function handle()
  local limit = clamp(params.limit, 1, 100, 30)
  local args, bind = new_params()
  -- cover_mbid: for a play with no release ID, the newest release ID of another
  -- play of the same artist and album, found through the
  -- teal_facts_release index. Display only, never stored or returned
  -- as the play's own releaseMbId.
  local cover_fallback =
    "COALESCE(p.release_mbid, (SELECT q.release_mbid FROM teal_play_facts q"
    .. " WHERE " .. same_name("q.artist", "p.artist")
    .. " AND " .. same_name("q.release_name", "p.release_name")
    .. " AND q.release_mbid IS NOT NULL ORDER BY q.played_at DESC LIMIT 1)) AS cover_mbid"
  -- alt_cover_mbid: for a play that has its own release ID, the newest release
  -- ID of another play of the same artist and album, for the cover when the
  -- Cover Art Archive has none of the play's own. Only the album's 50 newest
  -- plays are searched: popular single-edition albums would otherwise scan
  -- their whole history on every row, as every play carries the same ID.
  -- Display only, never stored.
  local alt_cover =
    "(CASE WHEN p.release_mbid IS NOT NULL THEN (SELECT w.release_mbid"
    .. " FROM (SELECT q.release_mbid, q.played_at FROM teal_play_facts q"
    .. " WHERE " .. same_name("q.artist", "p.artist")
    .. " AND " .. same_name("q.release_name", "p.release_name")
    .. " ORDER BY q.played_at DESC LIMIT 50) w"
    .. " WHERE w.release_mbid IS NOT NULL AND w.release_mbid <> p.release_mbid"
    .. " ORDER BY w.played_at DESC LIMIT 1) END) AS alt_cover_mbid"
  local sql = "SELECT p.uri, p.did, p.rkey, p.played_at, " .. cover_fallback
    .. ", " .. alt_cover
    .. ", r.record FROM teal_listens p"
    .. " JOIN happyview_records r ON r.uri = p.uri WHERE true" .. period_filter("all", bind)

  local actor = str(params.did)
  if actor then
    sql = sql .. " AND p.listener_id = (SELECT id FROM teal_listeners WHERE did = " .. bind(actor) .. ")"
  end
  sql = sql .. music_filter(params, bind)

  local cursor = str(params.cursor)
  if cursor then
    local played, key = string.match(cursor, "^(.+)|([^|]+)$")
    local seconds = played and parse_time(played, true)
    if seconds then
      sql = sql .. " AND (p.played_at, p.rkey) < (" .. bind(seconds) .. ", " .. bind(key) .. ")"
    end
  end

  local rows = with_schema(function()
    return db.raw(sql .. " ORDER BY p.played_at DESC, p.rkey DESC LIMIT " .. limit, args)
  end)

  local plays = {}
  for _, row in ipairs(rows) do
    local play = play_of(row.uri, row.did, row.record)
    play.playedTime = iso(tonumber(row.played_at))
    if play.releaseMbId == nil then
      play.coverMbId = str(row.cover_mbid)
    end
    play.altCoverMbId = str(row.alt_cover_mbid)
    table.insert(plays, play)
  end

  local last = rows[#rows]
  return {
    plays = toarray(plays),
    cursor = (#rows == limit and last) and (iso(tonumber(last.played_at)) .. "|" .. last.rkey) or nil,
  }
end
