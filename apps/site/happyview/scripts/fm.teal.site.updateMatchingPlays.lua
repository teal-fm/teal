-- Makes the same edit to the caller's other plays that have exactly the details
-- the play at `uri` still has. Without `edit` it only counts them.
--
-- "Exactly" means the track, every artist in order, the release, both
-- discriminants, every MusicBrainz ID and the ISRC, each present or absent
-- alike. `uri` itself is only edited by a last call, with `finish`: until then
-- it still says which plays are left, and an interrupted run can simply be
-- repeated. Only what `edit` changes about it is written to any of them.
local LIMIT = 25
-- A slow PDS gets smaller batches, well inside any proxy's request timeout.
local SECONDS = 8

-- The record fields that `details` reads, for grouping records in SQL.
local FIELDS = {
  "trackName", "trackDiscriminant", "trackMbId", "recordingMbId", "isrc", "artists", "artistNames",
  "artistMbIds", "releaseName", "releaseDiscriminant", "releaseMbId",
}

-- What has to be equal for two plays to match, as one string. `play` is as
-- from play_of, which has no track ID.
local function details(play, track_id)
  local function id(value)
    return (string.gsub(string.lower(str(value) or ""), "^mbid:", ""))
  end
  local ids = type(play.artistMbIds) == "table" and play.artistMbIds or {}
  local names, artist_ids = {}, {}
  for i, name in ipairs(type(play.artists) == "table" and play.artists or {}) do
    names[i], artist_ids[i] = name, id(ids[i])
  end
  return json.encode({
    str(play.trackName) or "", str(play.trackDiscriminant) or "", toarray(names), toarray(artist_ids),
    str(play.releaseName) or "", str(play.releaseDiscriminant) or "", id(play.releaseMbId),
    id(play.recordingMbId), str(play.isrc) or "", id(track_id),
  })
end

local function details_of(record)
  return details(play_of("", "", record), record.trackMbId)
end

-- An MBID as mbid_input returns it; nil for anything else a client wrote.
local function valid_mbid(value)
  local ok, id = pcall(mbid_input, value, "")
  return ok and id or nil
end

-- What `edit` changes about `play`: { fields, artists }, where false removes a
-- field and artists is nil when they're the same. Nil when nothing changes.
local function changes_to(play, edit, sent)
  local fields = {}
  local function text(key, value)
    if trimmed(play[key]) ~= value then fields[key] = value or false end
  end
  local function link(key, value)
    if value ~= nil and valid_mbid(play[key]) ~= (value or nil) then fields[key] = value end
  end
  text("trackName", edit.track)
  text("releaseName", edit.releaseName)
  if sent.trackDiscriminant ~= nil then text("trackDiscriminant", edit.trackDiscriminant) end
  if sent.releaseDiscriminant ~= nil then text("releaseDiscriminant", edit.releaseDiscriminant) end
  link("recordingMbId", edit.recording)
  link("releaseMbId", edit.release)

  local ids = play.artistMbIds or {}
  local same = #play.artists == #edit.artists
  for i, artist in ipairs(edit.artists) do
    same = same and trimmed(play.artists[i]) == artist.name
      and (artist.mbid == nil or valid_mbid(ids[i]) == (artist.mbid or nil))
  end
  if same and next(fields) == nil then return nil end
  return { fields = fields, artists = not same and edit.artists or nil }
end

local function apply(r, changes)
  -- With its schema, a record drops every field the lexicon doesn't name when
  -- it's saved. And it's only ever the caller's own repo that is written to.
  if r._schema then r._schema = nil end
  r:set_repo(caller_did)

  for key, value in pairs(changes.fields) do r[key] = value or nil end
  -- A track ID names a recording on one release, so it goes when either changes.
  if changes.fields.recordingMbId ~= nil or changes.fields.releaseMbId ~= nil then r.trackMbId = nil end

  if changes.artists then
    local before = {}
    for _, artist in ipairs(type(r.artists) == "table" and r.artists or {}) do
      if type(artist) == "table" and artist.artistName then before[artist.artistName] = artist end
    end
    local artists = {}
    for _, artist in ipairs(changes.artists) do
      local copy = {}
      for key, value in pairs(before[artist.name] or {}) do copy[key] = value end
      copy.artistName = artist.name
      if artist.mbid ~= nil then copy.artistMbId = artist.mbid or nil end
      table.insert(artists, copy)
    end
    r.artists = #artists > 0 and artists or nil
    -- The older flat fields would contradict the edit, so they go.
    r.artistNames = nil
    r.artistMbIds = nil
  end
end

-- The CID a record has on its PDS right now, or nil once it's gone.
local function live_cid(pds, uri)
  local collection, rkey = string.match(uri, "([^/]+)/([^/]+)$")
  local query = "repo=" .. caller_did .. "&collection=" .. collection .. "&rkey=" .. rkey
  local response = http.get(pds .. "/xrpc/com.atproto.repo.getRecord?" .. string.gsub(query, "%%", "%%25"))
  if response.status == 200 then return json.decode(response.body).cid end
  if string.find(response.body, "RecordNotFound", 1, true) then return nil end
  error("PDS getRecord returned " .. response.status .. ": " .. response.body, 0)
end

-- True once the play at uri and its twin are edited; false if it no longer has
-- the details to match, here or on the PDS. HappyView's writes can't be made
-- conditional on a CID, so checking right before is as close as it gets.
local function update(pds, uri, wanted, changes)
  local plays = own_plays(uri)
  if not plays then return false end

  local shown, twin
  for _, play in ipairs(plays) do
    if play.record._uri == uri then shown = play else twin = play end
  end
  if not shown or details_of(shown.record) ~= wanted then return false end
  if live_cid(pds, uri) ~= shown.record._cid then return false end
  if twin then
    local cid = live_cid(pds, twin.record._uri)
    if cid and cid ~= twin.record._cid then return false end
    if not cid then twin = nil end
  end

  -- The twin goes first: if the second write fails, the play as shown still
  -- matches, so another run finishes both.
  if twin then
    apply(twin.record, changes)
    twin.record:save()
    if live_cid(pds, uri) ~= shown.record._cid then return false end
  end
  local r = shown.record
  apply(r, changes)
  r:save()
  -- The edit is made by now. If this fails, the firehose brings it along.
  pcall(index_play, uri, caller_did, shown.rkey, shown.collection, {
    trackName = r.trackName, releaseName = r.releaseName, artists = r.artists, artistNames = r.artistNames,
    playedTime = r.playedTime, releaseMbId = r.releaseMbId,
  })
  return true
end

function handle()
  local plays, refusal = own_plays(input.uri)
  if not plays then return refusal end
  -- The stable copy is the one the site shows.
  local source = plays[1]
  if plays[2] and plays[2].collection == "fm.teal.feed.play" then source = plays[2] end
  local wanted = details_of(source.record)
  -- Counting checks the play as the page shows it, then hands out `match` for
  -- the edits, which also covers the track ID that pages don't have.
  local current
  if input.edit == nil then
    current = type(input.from) == "table" and details(input.from, source.record.trackMbId) == wanted
  else
    current = input.match == wanted
  end
  if not current then
    return refuse("Changed", "This listen has changed since you opened the page. Reload it and try again.")
  end

  local play = play_of(input.uri, caller_did, source.record)
  local args, bind = new_params()
  local artist = play.artists[1]
  local pairs_sql = {}
  for _, field in ipairs(FIELDS) do
    table.insert(pairs_sql, "'" .. field .. "', r.record::json->'" .. field .. "'")
  end
  -- The indexed names narrow it down; `details` then decides.
  local matching = [[ FROM (
      SELECT p.uri, p.rkey, json_build_object(]] .. table.concat(pairs_sql, ", ") .. [[)::text AS details
      FROM teal_listens p JOIN happyview_records r ON r.uri = p.uri
      WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = ]] .. bind(caller_did) .. [[)
        AND p.rkey <> ]] .. bind(source.rkey) .. " AND p.track = " .. bind(play.trackName)
    .. " AND " .. same_name("p.track", bind(play.trackName))
    .. (artist and " AND " .. same_name("p.artist", bind(artist)) or " AND p.artist IS NULL")
    .. " AND COALESCE(p.release_name, '') = " .. bind(play.releaseName or "") .. ") m"
  local groups = with_schema(function()
    return db.raw("SELECT details, count(*) AS count" .. matching .. " GROUP BY details", args)
  end)
  local same, count = {}, 0
  for _, group in ipairs(groups) do
    if details_of(json.decode(group.details)) == wanted then
      table.insert(same, group.details)
      count = count + tonumber(group.count)
    end
  end
  if input.edit == nil then return { count = count, match = wanted } end

  if type(input.edit) ~= "table" then return refuse("InvalidRequest", "The edit must be an object.") end
  local edit, invalid = play_edit(input.edit)
  if not edit then return invalid end
  local changes = changes_to(play, edit, input.edit)
  if not changes then return refuse("InvalidRequest", "That edit doesn't change anything.") end

  local result = { updated = {}, skipped = {}, failed = {} }
  local rows = {}
  if input.finish == true then
    rows = { { uri = source.record._uri, rkey = source.rkey } }
  elseif #same > 0 then
    local sql = "SELECT m.uri, m.rkey" .. matching
      .. " WHERE m.details IN (SELECT json_array_elements_text(" .. bind(json.encode(toarray(same))) .. "::json))"
    local cursor = str(input.cursor)
    if cursor then sql = sql .. " AND m.rkey < " .. bind(cursor) end
    rows = db.raw(sql .. " ORDER BY m.rkey DESC LIMIT " .. LIMIT, args)
  end

  local pds = #rows > 0 and atproto.resolve_service_endpoint(caller_did)
  if #rows > 0 and not pds then return refuse("Unavailable", "Couldn't reach your account's server.") end
  local started = os.time()
  for i, row in ipairs(rows) do
    local ok, updated = pcall(update, string.gsub(pds, "/+$", ""), row.uri, wanted, changes)
    if ok and updated then
      table.insert(result.updated, row.uri)
    elseif ok then
      table.insert(result.skipped, row.uri)
    else
      local message = tostring(updated)
      log("updateMatchingPlays " .. row.uri .. ": " .. message)
      local status = tonumber(string.match(message, "returned (%d%d%d)")) or 0
      if status == 400 or status == 404 or status == 409 or status == 413 or status == 422 then
        -- This one record's fault, so the rest can still go ahead.
        table.insert(result.failed, row.uri)
      else
        -- An expired sign-in has to reach the browser as one.
        if #result.updated == 0 and string.find(message, "AUTH_ERROR:", 1, true) then error(updated, 0) end
        result.stopped = status == 429 and "RateLimited" or "Unavailable"
        break
      end
    end
    if (i < #rows and os.time() - started >= SECONDS) or i == LIMIT then
      result.cursor = row.rkey
      break
    end
  end
  for _, key in ipairs({ "updated", "skipped", "failed" }) do result[key] = toarray(result[key]) end
  return result
end
