-- Looks up the releases waiting in teal_releases on MusicBrainz: their titles
-- and album artists, which album_rows (see prelude.lua) uses to put albums back
-- together. The site calls this in the background, one call at a time.

-- MusicBrainz allows a request a second, turns many away when it's busy, and
-- returns at most 100 search results.
local REQUESTS = 6
local BATCH = 100
local USER_AGENT = "teal-site/1.0 (https://github.com/teal-fm/teal)"

local function look_up(ids)
  local response = http.get(
    "https://musicbrainz.org/ws/2/release/?fmt=json&limit=" .. BATCH
      .. "&query=reid:(" .. table.concat(ids, "%20OR%20") .. ")",
    { headers = { ["User-Agent"] = USER_AGENT } }
  )
  if response.status ~= 200 then return nil end
  local found = {}
  for _, release in ipairs(json.decode(response.body).releases or {}) do
    local artist = ""
    for _, credit in ipairs(release["artist-credit"] or {}) do
      artist = artist .. (str(credit.name) or "") .. (str(credit.joinphrase) or "")
    end
    table.insert(found, { id = release.id, title = release.title, artist = plain(artist) })
  end
  return found
end

local function resolve()
  local resolved = 0
  for request = 1, REQUESTS do
    local ids = {}
    for _, row in ipairs(db.raw("SELECT id FROM teal_releases WHERE checked_at = 0 LIMIT " .. BATCH)) do
      table.insert(ids, row.id)
    end
    if #ids == 0 then break end
    if request > 1 then db.raw("SELECT 1 AS n FROM pg_sleep(1.1)") end

    local ok, found = pcall(look_up, ids)
    if ok and found then
      db.raw([[
        UPDATE teal_releases r SET title = f.title, artist = NULLIF(f.artist, ''), checked_at = $3
        FROM json_array_elements_text($1::json) AS i(id)
          LEFT JOIN json_to_recordset($2::json) AS f(id text, title text, artist text) ON f.id = i.id
        WHERE r.id = i.id]],
        { json.encode(toarray(ids)), json.encode(toarray(found)), os.time() }
      )
      resolved = resolved + #ids
    end
  end
  return resolved
end

function handle()
  return with_schema(function()
    if not claim("releases") then return { resolved = 0 } end
    local ok, resolved = pcall(resolve)
    release("releases")
    if not ok then error(resolved, 0) end
    return { resolved = resolved }
  end)
end
