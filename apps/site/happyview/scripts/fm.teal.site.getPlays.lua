local COVER_POOL = 50

-- A record's releaseDiscriminant, in lowercase, or "". Postgres can't read JSON
-- text with a NUL in it, and one such record would fail the whole list.
local function edition(record)
  return "lower(CASE WHEN strpos(" .. record .. ", '\\u0000') > 0 THEN ''"
    .. " ELSE COALESCE(" .. record .. "::json->>'releaseDiscriminant', '') END)"
end

-- The cursor is "<played_at>|<rkey>" of the last play on the previous page.
function handle()
  local limit = clamp(params.limit, 1, 100, 30)
  local args, bind = new_params()
  -- cover_mbid: for a play with no release ID, the newest release ID of another
  -- play of the same artist and album, found through the
  -- teal_facts_cover index. Editions often look different, so a play with the
  -- same discriminant comes first, if one of the newest COVER_POOL has it. Only
  -- the record has that, and reading stops at the first match. Display only,
  -- never stored or returned as the play's own releaseMbId.
  local lenders = " FROM teal_listens q"
    .. " WHERE " .. same_name("q.artist", "p.artist")
    .. " AND " .. same_name("q.release_name", "p.release_name")
    .. " AND q.release_mbid IS NOT NULL ORDER BY q.played_at DESC LIMIT "
  local cover_fallback =
    "COALESCE(p.release_mbid, (SELECT c.release_mbid"
    .. " FROM (SELECT q.release_mbid, q.uri, q.played_at" .. lenders .. COVER_POOL .. ") c"
    .. " JOIN happyview_records e ON e.uri = c.uri"
    .. " WHERE " .. edition("e.record") .. " = " .. edition("r.record")
    .. " ORDER BY c.played_at DESC LIMIT 1), (SELECT q.release_mbid" .. lenders .. "1)) AS cover_mbid"
  local sql = "SELECT p.uri, p.did, p.rkey, p.played_at, " .. cover_fallback
    .. ", r.record FROM teal_listens p"
    .. " JOIN happyview_records r ON r.uri = p.uri WHERE true" .. period_filter("all", bind)

  local actor = str(params.did)
  if actor then
    sql = sql .. " AND p.listener_id = (SELECT id FROM teal_listeners WHERE did = " .. bind(actor) .. ")"
  end
  local range, refused = range_filter(params, bind)
  if not range then return refused end
  sql = sql .. range
  -- An account's library matches an album its own way; see library_filter.
  local library = actor and (params.library == true or params.library == "true")
  sql = sql .. (library
    and with_schema(function() return (library_filter(params, "all", bind)) end)
    or music_filter(params, bind))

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
    table.insert(plays, play)
  end

  local last = rows[#rows]
  return {
    since = params.since,
    ["until"] = params["until"],
    music = library and library_music(params) or nil,
    plays = toarray(plays),
    cursor = (#rows == limit and last) and (iso(tonumber(last.played_at)) .. "|" .. last.rkey) or nil,
  }
end
