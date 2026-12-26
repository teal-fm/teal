-- Check both collections, including absence. A new twin must never be
-- deleted just because the listener saw its sibling in an earlier scan.
local function checked(snapshot, seen)
  if type(snapshot) ~= "table" or not str(snapshot.cid) then return nil end
  local copies = own_plays(snapshot.uri)
  if not copies then return nil end
  local main, twin
  for _, copy in ipairs(copies) do
    if copy.record._uri == snapshot.uri then main = copy else twin = copy end
  end
  if not main or seen[main.rkey] or main.record._cid ~= snapshot.cid then return nil end
  if twin then
    if not str(snapshot.twinCid) or twin.record._cid ~= snapshot.twinCid then return nil end
  elseif snapshot.twinCid ~= nil then return nil end
  seen[main.rkey] = true
  main.time = parse_time(main.record.playedTime)
  main.twin = twin
  if main.time then return main end
end

-- Reject unrelated tracks even if the records belong to the same listener
-- and have the same timestamp. Credits can vary for a shared recording.
local function recording_id(record)
  local ok, id = pcall(mbid_input, record.recordingMbId, "Invalid recording ID.")
  return ok and id or nil
end

local function credits(record)
  local names = artists_of(record)
  if #names == 0 or not trimmed(record.trackName) then return nil end
  local parts = { record.trackName, record.trackDiscriminant or "" }
  for _, name in ipairs(names) do table.insert(parts, name) end
  for i, part in ipairs(parts) do
    parts[i] = string.lower(string.gsub(trimmed(part) or "", "%s+", " "))
  end
  return json.encode(parts)
end

local function same_track(target, removing)
  local id = recording_id(target)
  local names = credits(target)
  for _, item in ipairs(removing) do
    local other = recording_id(item.record)
    if id and other then
      if id ~= other then return false end
    else
      local label = credits(item.record)
      if not names or not label then return false end
      -- Lua only folds ASCII. Check non-ASCII differences as Postgres text.
      if names ~= label and not db.raw(
        "SELECT 1 AS matched WHERE lower(normalize($1::text)) = lower(normalize($2::text))",
        { names, label }
      )[1] then return false end
    end
  end
  return true
end

-- The client selects a source, never a replacement value.
local function detail(target, source, field)
  if field == "duration" then
    local n = source.duration
    if not target.duration and math.type(n) == "integer" and n > 0 and n <= 86400 then return n end
  elseif field == "isrc" then
    local code = str(source.isrc)
    if not str(target.isrc) and code and #code == 12 and string.match(code, "^%w+$") then return code end
  elseif field == "recordingMbId" or field == "releaseMbId" then
    if str(target[field]) then return nil end
    if field == "releaseMbId" and (not str(target.releaseName) or target.releaseName ~= source.releaseName
      or str(target.releaseDiscriminant) ~= str(source.releaseDiscriminant)) then return nil end
    return mbid_input(source[field], "Invalid MusicBrainz ID.")
  end
end

local function remove(copy)
  local uri = copy.record._uri
  copy.record:delete()
  unindex_play(uri)
end

function handle()
  if not str(caller_did) or delegate_did then
    return refuse("Forbidden", "You can only merge your own listens.")
  end
  if type(input.remove) ~= "table" or #input.remove < 1 or #input.remove > 10
    or (input.fill ~= nil and (type(input.fill) ~= "table" or #input.fill > 4)) then
    return refuse("InvalidRequest", "Invalid duplicate selection.")
  end

  local function changed()
    return refuse("InvalidRequest", "The selected listens have changed. Scan again.")
  end
  local seen, sources, removing = {}, {}, {}
  local keep = checked(input.keep, seen)
  if not keep then return changed() end
  local target = keep.record
  local oldest, newest = keep.time, keep.time
  local recording = recording_id(target)
  for _, snapshot in ipairs(input.remove) do
    local item = checked(snapshot, seen)
    if not item then return changed() end
    oldest, newest = math.min(oldest, item.time), math.max(newest, item.time)
    if newest - oldest > 5 then return changed() end
    local id = recording_id(item.record)
    if id and recording and id ~= recording then return changed() end
    recording = recording or id
    sources[snapshot.uri] = item.record
    table.insert(removing, item)
  end

  if not same_track(target, removing) then return changed() end

  local updates = {}
  for _, choice in ipairs(input.fill or {}) do
    if type(choice) ~= "table" then return changed() end
    local source = sources[choice.source]
    if not source or updates[choice.field] then return changed() end
    local ok, value = pcall(detail, target, source, choice.field)
    if not ok or not value then return changed() end
    updates[choice.field] = value
  end

  -- Save first. A failed enrichment must leave every source in place.
  if next(updates) then
    for field, value in pairs(updates) do target[field] = value end
    target:save()
    index_play(target._uri, caller_did, keep.rkey, keep.collection, target)
  end
  for _, item in ipairs(removing) do
    -- If interrupted, leave the indexed copy until its shadow is gone.
    if item.twin then remove(item.twin) end
    remove(item)
  end
  return { removed = #removing, cid = target._cid }
end
