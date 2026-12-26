-- Run from apps/site with Lua 5.4. Only in-memory records are used.
-- cat happyview/scripts/{prelude,fm.teal.site.mergePlays}.lua happyview/mergePlays.test.lua | lua
local records, events
caller_did = "did:plc:listener"
Record = { load = function(uri) return records[uri] end }
toarray = function(items) return items end
json = { encode = function(parts) return table.concat(parts, "|") end }
db = { raw = function() return {} end } -- no additional Unicode matches
index_play = function() table.insert(events, "index") end
unindex_play = function() table.insert(events, "unindex") end

local function play(key, alpha)
  local uri = "at://" .. caller_did .. (alpha and "/fm.teal.alpha.feed.play/" or "/fm.teal.feed.play/") .. key
  local r = {
    _uri = uri, _cid = "cid-" .. key, trackName = "Song", artistNames = { "Artist" },
    playedTime = "2025-01-01T00:00:00Z", releaseName = "Album",
  }
  function r:delete() table.insert(events, alpha and "alpha" or key) end
  function r:save() self._cid = "new"; table.insert(events, "saved") end
  records[uri] = r
  return { uri = uri, cid = r._cid }
end

local function setup()
  records, events = {}, {}
  input = { keep = play("a"), remove = { play("b"), play("c") } }
  return records[input.keep.uri], records[input.remove[1].uri]
end

local a, b = setup()
b.duration = 153
b.isrc = "ABCDEFGHIJKL"
b.releaseMbId = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
input.fill = {
  { field = "duration", source = b._uri },
  { field = "isrc", source = b._uri },
  { field = "releaseMbId", source = b._uri },
}
input.remove[1].twinCid = play("b", true).cid
local result = handle()
assert(result.removed == 2 and result.cid == "new")
assert(a.duration == 153 and a.isrc == b.isrc and a.releaseMbId == "mbid:" .. b.releaseMbId)
assert(table.concat(events, ",") == "saved,index,alpha,unindex,b,unindex,c,unindex")

setup()
assert(handle().removed == 2 and table.concat(events, ",") == "b,unindex,c,unindex")

a, b = setup()
b.duration = 133
input.fill = { { field = "duration", source = b._uri } }
function a:save() error("save failed") end
assert(not pcall(handle) and #events == 0)

-- Each case must reject the whole batch, even when the last item fails.
local function reject(change)
  change(setup())
  assert(handle().error and #events == 0)
end

reject(function(keep) keep._cid = "changed" end)
reject(function(_, copy) copy._cid = "changed" end)
reject(function(keep) records[keep._uri] = nil end)
reject(function() input.remove[2] = input.keep end)
reject(function() input.remove[2] = input.remove[1] end)
reject(function() input.remove[2].uri = "at://did:plc:other/fm.teal.feed.play/c" end)
reject(function(_, copy) copy.playedTime = "2025-01-01T00:00:06Z" end)
reject(function(_, copy) copy.trackName = "Another song" end)
reject(function(_, copy) copy.artistNames = { "Another artist" } end)
reject(function() play("b", true) end)
reject(function() input.remove[2].twinCid = "missing" end)
reject(function(_, copy) input.fill = { { field = "trackName", source = copy._uri } } end)
reject(function(keep, copy)
  keep.duration, copy.duration = 122, 133
  input.fill = { { field = "duration", source = copy._uri } }
end)
reject(function() delegate_did = "did:plc:other" end)
