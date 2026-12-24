-- Adds listens the caller picked by hand to their own account, in order, and to
-- the listening history straight away. Each listen's record key comes from when
-- it was played and what it is, so sending the same one again changes nothing:
-- after a failure the caller can safely send them all once more.
local MAX_LISTENS = 20

-- The play lexicons cap names at 256 bytes.
local function name_input(value, what)
  local name = trimmed(value)
  if name and #name > 256 then error(what .. " can be at most 256 characters.", 0) end
  return name
end

local function artists_input(list)
  if list == nil then return nil end
  if type(list) ~= "table" or #list > 32 then error("A listen can have at most 32 artists.", 0) end
  local artists = {}
  for _, item in ipairs(list) do
    local name = type(item) == "table" and name_input(item.name, "Artist names")
    if not name then error("An artist needs a name.", 0) end
    table.insert(artists, {
      artistName = name,
      artistMbId = mbid_input(item.mbid, "An artist's MusicBrainz ID isn't one.") or nil,
    })
  end
  return #artists > 0 and artists or nil
end

-- A play record from one listen of the input, and when it was played in Unix
-- seconds. Errors with a message when it isn't one.
local function record_of(listen)
  if type(listen) ~= "table" then error("That isn't a listen.", 0) end
  local track = name_input(listen.trackName, "Track names")
  if not track then error("A listen needs a track name.", 0) end
  -- parse_time forgives what clients write; here it has to read back the same,
  -- which leaves out dates like 31 February.
  local time = listen.playedTime
  local utc = type(time) == "string" and string.match(time, "^(%d+%-%d%d%-%d%dT%d%d:%d%d:%d%d)%.?%d*Z$")
  local played = utc and parse_time(time)
  if not played or iso(played) ~= utc .. "Z" then
    error("A listen needs the date and time it was played, in UTC.", 0)
  end
  if played > os.time() then error("A listen can't be in the future.", 0) end

  local duration = listen.duration
  if duration ~= nil and (math.type(duration) ~= "integer" or duration < 1 or duration > 86400) then
    error("A track's length must be in whole seconds.", 0)
  end
  local isrc = listen.isrc
  if isrc ~= nil and not (type(isrc) == "string" and string.match(isrc, "^%w+$") and #isrc == 12) then
    error("That ISRC isn't one.", 0)
  end

  return {
    trackName = track,
    trackMbId = mbid_input(listen.trackMbId, "That track ID isn't a MusicBrainz ID.") or nil,
    recordingMbId = mbid_input(listen.recordingMbId, "That recording ID isn't a MusicBrainz ID.") or nil,
    duration = duration,
    artists = artists_input(listen.artists),
    releaseName = name_input(listen.releaseName, "Album names"),
    releaseMbId = mbid_input(listen.releaseMbId, "That release ID isn't a MusicBrainz ID.") or nil,
    isrc = isrc,
    -- Set here so they can only say what's true: these were typed in, on this site.
    musicServiceUri = "local:manual",
    submissionClientAgent = "fm.teal.site/1.0.0",
    playedTime = iso(played),
  }, played
end

-- A TID whose time is when the listen was played. The digits below a second,
-- and the clock ID, are a hash (FNV-1a) of the recording, or of the names.
local function key_of(record, played)
  local artist = record.artists and record.artists[1].artistName or ""
  local hash = 2166136261
  for _, byte in ipairs({ string.byte(record.recordingMbId or (record.trackName .. "\31" .. artist), 1, -1) }) do
    hash = ((hash ~ byte) * 16777619) & 0xffffffff
  end
  return TID.fromNumber((played * 1000000 + hash % 1000000) << 10 | (hash // 1000000) & 1023)
end

function handle()
  if not caller_did or delegate_did then
    return refuse("Forbidden", "You can only add listens to your own account.")
  end
  local listens = input.listens
  if type(listens) ~= "table" or #listens == 0 then
    return refuse("InvalidRequest", "Pick at least one track.")
  end
  if #listens > MAX_LISTENS then
    return refuse("InvalidRequest", "Send at most " .. MAX_LISTENS .. " listens at a time.")
  end

  -- Check them all before writing any.
  local plays = {}
  for _, listen in ipairs(listens) do
    local ok, record, played = pcall(record_of, listen)
    if not ok then return refuse("InvalidRequest", tostring(record)) end
    table.insert(plays, { record = record, rkey = key_of(record, played) })
  end

  for i, play in ipairs(plays) do
    local uri = "at://" .. caller_did .. "/fm.teal.feed.play/" .. play.rkey
    local record = play.record
    -- One that's here already was saved before, and may have been edited since.
    local saved = Record.load(uri)
    if saved then
      record = saved
    else
      -- With a URI, save() puts rather than creates. A put of a record the
      -- account already has succeeds, in case an earlier reply was lost.
      local fields = { _uri = uri }
      for name, value in pairs(record) do fields[name] = value end
      local ok, reason = pcall(function() Record("fm.teal.feed.play", fields):save() end)
      if not ok then
        -- An expired sign-in has to reach HappyView, to become a 401.
        if i == 1 and string.find(tostring(reason), "AUTH_ERROR:", 1, true) then error(reason, 0) end
        log("createPlays: " .. tostring(reason))
        return { saved = i - 1, message = "Something went wrong on your account's server." }
      end
    end
    -- It's saved whatever happens here; the firehose indexes it too.
    pcall(index_play, uri, caller_did, play.rkey, "fm.teal.feed.play", record)
  end
  return { saved = #plays }
end
