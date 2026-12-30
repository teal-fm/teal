local COVER_POOL = 50
local COVER_ARTISTS = 10

-- A record as JSON. Postgres can't read JSON text with a NUL in it, and one
-- such record would fail the whole list.
local function json_of(record)
  return "(CASE WHEN strpos(" .. record .. ", '\\u0000') > 0 THEN '{}' ELSE " .. record .. " END)::json"
end

local function edition(record)
  return "lower(COALESCE(" .. json_of(record) .. "->>'releaseDiscriminant', ''))"
end

-- An ID to borrow for the cover of p, a play with record r and no release ID,
-- from another play of the same album found through the teal_facts_cover index.
-- Editions often look different, so in order it's the newest from:
--   1. the same artist and edition
--   2. the same edition, by someone else credited on p. A remix is often
--      credited to the remixer first. Two artists can each have a "Greatest
--      Hits", so not for those names.
--   3. the same artist, whatever the edition
-- Only the record has the edition, so 1 and 2 check just each artist's newest
-- COVER_POOL plays with an ID, and stop at the first match.
local function borrowed_cover()
  local function lenders(artist, limit)
    return " FROM teal_listens q WHERE " .. same_name("q.artist", artist)
      .. " AND " .. same_name("q.release_name", "p.release_name")
      .. " AND q.release_mbid IS NOT NULL ORDER BY q.played_at DESC LIMIT " .. limit
  end
  local function same_edition(artist)
    return "SELECT c.release_mbid FROM (SELECT q.release_mbid, q.uri, q.played_at"
      .. lenders(artist, COVER_POOL) .. ") c JOIN happyview_records e ON e.uri = c.uri"
      .. " WHERE " .. edition("e.record") .. " = " .. edition("r.record")
      .. " ORDER BY c.played_at DESC LIMIT 1"
  end
  local artists = json_of("r.record") .. "->'artists'"
  local credited = "json_array_elements(CASE json_typeof(" .. artists .. ") WHEN 'array' THEN "
    .. artists .. " ELSE '[]' END) WITH ORDINALITY AS a(credit, position)"
  return "COALESCE((" .. same_edition("p.artist") .. "), (SELECT s.release_mbid FROM " .. credited
    .. " CROSS JOIN LATERAL (" .. same_edition(plain_sql("COALESCE(a.credit->>'artistName', a.credit->>'name')")) .. ") s"
    .. " WHERE a.position BETWEEN 2 AND " .. COVER_ARTISTS
    .. " AND lower(p.release_name) NOT IN (" .. GENERIC_NAMES .. ")"
    .. " ORDER BY a.position LIMIT 1), (SELECT q.release_mbid" .. lenders("p.artist", 1) .. "))"
end

-- The cursor is "<played_at>|<rkey>" of the last play on the previous page.
function handle()
  local limit = clamp(params.limit, 1, 100, 30)
  local args, bind = new_params()
  -- cover_mbid is display only, never stored or returned as the play's own
  -- releaseMbId.
  local cover_fallback = "COALESCE(p.release_mbid, " .. borrowed_cover() .. ") AS cover_mbid"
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
