-- Read up to 10,000 index rows, fetching at most 500 original records.
-- A match within five seconds must also have a neighbour within five seconds.
-- Keep both ends of the page too, since their neighbours may be on other pages.
function handle()
  if not str(caller_did) then return refuse("Forbidden", "Sign in to scan your listens.") end

  -- Bind the actual listener ID so Postgres can plan for a large account
  -- and walk its time index instead of sorting its whole history each page.
  local listener = with_schema(function()
    return db.raw("SELECT id FROM teal_listeners WHERE did = $1", { caller_did })[1]
  end)
  if not listener then return { scanned = 0, plays = toarray({}) } end

  local args, bind = new_params()
  local filter = "listener_id = " .. bind(listener.id)
  local cursor = str(input.cursor)
  if cursor then
    local seconds, key = string.match(cursor, "^(%-?%d+)|([^|]+)$")
    local time = math.tointeger(seconds)
    if not time then return refuse("InvalidRequest", "Invalid scan cursor.") end
    filter = filter .. " AND (played_at, rkey) < (" .. bind(time) .. ", " .. bind(key) .. ")"
  end

  local rows = with_schema(function()
    return db.raw([[
      WITH page AS (
        SELECT uri, played_at, rkey FROM teal_listens WHERE ]] .. filter .. [[
        ORDER BY played_at DESC, rkey DESC LIMIT 10000
      ), neighbours AS (
        SELECT *, row_number() OVER w AS scanned,
               lag(played_at, 1, played_at) OVER w AS newer,
               lead(played_at, 1, played_at) OVER w AS older
        FROM page WINDOW w AS (ORDER BY played_at DESC, rkey DESC)
      ), candidates AS (
        SELECT * FROM neighbours WHERE newer - played_at <= 5 OR played_at - older <= 5
        ORDER BY played_at DESC, rkey DESC LIMIT 500
      )
      SELECT c.uri, c.played_at, c.rkey, c.scanned, r.record, r.cid, twin.cid AS twin_cid
      FROM candidates c LEFT JOIN happyview_records r ON r.uri = c.uri
      LEFT JOIN happyview_records twin ON twin.uri = 'at://' || r.did ||
        CASE r.collection WHEN 'fm.teal.feed.play' THEN '/fm.teal.alpha.feed.play/'
          ELSE '/fm.teal.feed.play/' END || c.rkey
      ORDER BY c.played_at DESC, c.rkey DESC
    ]], args)
  end)

  local plays = {}
  for _, row in ipairs(rows) do
    local record = str(row.record) and json.decode(row.record)
    -- The index can fall back to the time of an import. Only compare real
    -- playback times, or an entire import might look like duplicates.
    if record and parse_time(record.playedTime) == tonumber(row.played_at) and str(record.trackName) then
      local play = play_of(row.uri, caller_did, record)
      play.cid = str(row.cid)
      play.twinCid = str(row.twin_cid)
      play.playedTime = iso(tonumber(row.played_at))
      table.insert(plays, play)
    end
  end

  local last = rows[#rows]
  local scanned = last and tonumber(last.scanned) or 0
  return {
    scanned = scanned,
    plays = toarray(plays),
    cursor = (scanned == 10000 or #rows == 500) and (last.played_at .. "|" .. last.rkey) or nil,
  }
end
