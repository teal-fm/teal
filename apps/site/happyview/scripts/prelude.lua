-- Shared helpers. sync.ts prepends this file to every script, because
-- HappyView's sandbox has no `require`. Every query here is Postgres SQL.

-- HappyView keeps each record as JSON text, which is too slow to aggregate
-- across millions of plays. The record script copies the few fields the site
-- needs into teal_listens as plays are indexed, one row per (did, rkey): an
-- account that moved off the alpha namespace often holds the same play in
-- both collections under the same rkey, and the stable copy wins.
local SCHEMA = {
  -- Titles and album artists of MusicBrainz releases, looked up by
  -- resolveReleases. checked_at is 0 until then; the rest stays NULL for an ID
  -- MusicBrainz doesn't know.
  [[CREATE TABLE IF NOT EXISTS teal_releases (
    id TEXT PRIMARY KEY,
    title TEXT,
    artist TEXT,
    checked_at BIGINT NOT NULL DEFAULT 0
  )]],
  -- Leaderboards, recomputed once they go stale.
  [[CREATE TABLE IF NOT EXISTS teal_site_cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    computed_at BIGINT NOT NULL
  )]],
  -- Each artist's all-time #1 listener, rebuilt by getTopListenerArtists.
  [[CREATE TABLE IF NOT EXISTS teal_top_listeners (
    artist_key TEXT PRIMARY KEY,
    artist TEXT NOT NULL,
    did TEXT NOT NULL,
    plays INTEGER NOT NULL,
    listeners INTEGER NOT NULL,
    total_plays INTEGER NOT NULL
  )]],
  "CREATE INDEX IF NOT EXISTS teal_top_listeners_did ON teal_top_listeners (did, listeners DESC, total_plays DESC)",
  "CREATE TABLE IF NOT EXISTS teal_user_stats (did TEXT PRIMARY KEY, plays BIGINT NOT NULL) WITH (fillfactor = 50)",
  -- STORAGE_SCHEMA
}

-- Runs fn, creating the site's tables first if fn failed for want of them.
-- Concurrent first runs can race on CREATE, hence the pcalls.
local function with_schema(fn)
  local ok, result = pcall(fn)
  if ok then return result end
  if not string.find(tostring(result), "teal_", 1, true) then error(result, 0) end
  -- Never create an empty projection over a legacy installation, or replace
  -- its routing triggers while an online migration is in progress.
  local state = db.raw([[SELECT CASE
      WHEN to_regclass('teal_plays') IS NOT NULL THEN 'legacy'
      WHEN to_regclass('teal_listens') IS NOT NULL AND EXISTS (
        SELECT FROM pg_trigger WHERE tgrelid=to_regclass('teal_listens') AND tgname='teal_route'
      ) THEN 'ready' ELSE 'empty' END AS storage]])[1]
  if state and state.storage == "ready" and string.find(tostring(result), "teal_releases", 1, true) then
    pcall(db.raw, SCHEMA[1])
    return fn()
  end
  if state and state.storage ~= "empty" then error(result, 0) end
  for _, statement in ipairs(SCHEMA) do
    pcall(db.raw, statement)
  end
  return fn()
end

-- Leaderboards are rebuilt by one request at a time. claim(key) is true when this
-- request takes key's rebuild lock; a rebuild that dies frees it after
-- LOCK_SECONDS.
local LOCK_SECONDS = 300

local function claim(key)
  local now_s = os.time()
  return db.raw(
    [[INSERT INTO teal_site_cache (key, value, computed_at) VALUES ($1, '', $2)
      ON CONFLICT (key) DO UPDATE SET computed_at = EXCLUDED.computed_at
      WHERE teal_site_cache.computed_at < $3
      RETURNING key]],
    { "lock:" .. key, now_s, now_s - LOCK_SECONDS }
  )[1] ~= nil
end

local function release(key)
  db.raw("DELETE FROM teal_site_cache WHERE key = $1", { "lock:" .. key })
end

local PERIODS = { day = 86400, week = 604800, month = 2592000, year = 31536000 }

local function clamp(value, low, high, default)
  local n = math.floor(tonumber(value) or default)
  if n < low then return low end
  if n > high then return high end
  return n
end

local function period_of(value, default)
  if value == "all" or PERIODS[value] then return value end
  return default
end

-- Only the API and its cursors use formatted UTC timestamps.
local function iso(t)
  return os.date("!%Y-%m-%dT%H:%M:%SZ", t)
end

-- Positional parameters for db.raw: bind(v) appends v and returns its "$n".
local function new_params()
  local params = {}
  return params, function(value)
    table.insert(params, value)
    return "$" .. #params
  end
end

-- Plays stamped in the future are clock mistakes, so every period stops at now.
local function period_filter(period, bind)
  local now = os.time()
  local sql = " AND p.played_at <= " .. bind(now + 600)
  local span = PERIODS[period]
  if span then
    sql = sql .. " AND p.played_at >= " .. bind(now - span)
  end
  return sql
end

local function str(value)
  if type(value) == "string" and value ~= "" then return value end
  return nil
end

-- Clients spell the same name with typographic or typewriter punctuation:
-- "Don’t" and "Don't". teal_play_facts holds the plain spelling, so anything
-- compared with its names has to be plain too. Records keep their own.
-- storage/plain-names.sql repeats this list for rows from before it.
local PLAIN = {
  { "‘", "'" }, { "’", "'" }, { "“", '"' }, { "”", '"' },
  { "‐", "-" }, { "‑", "-" }, { "…", "..." }, -- U+2010 and U+2011 hyphens
}

local function plain(name)
  if not name then return nil end
  for _, pair in ipairs(PLAIN) do
    name = string.gsub(name, pair[1], pair[2])
  end
  return name
end

-- The same as SQL, for a name out of a record.
local function plain_sql(value)
  for _, pair in ipairs(PLAIN) do
    value = "replace(" .. value .. ", '" .. pair[1] .. "', '" .. string.gsub(pair[2], "'", "''") .. "')"
  end
  return value
end

-- The compact indexes use 32-bit hashes. Always recheck the original
-- case-insensitive predicate so collisions can never mix different names.
local function same_name(column, value)
  local a, b = "lower(" .. column .. ")", "lower(" .. value .. ")"
  -- Treat a missing name as a failed recheck. COALESCE also keeps Postgres
  -- from estimating the name and its hash as two independent equalities,
  -- which can make it sort an artist's entire history for a single page.
  return "hashtext(" .. a .. ") = hashtext(" .. b .. ")"
    .. " AND COALESCE(" .. a .. " = " .. b .. ", false)"
end

-- Albums --------------------------------------------------------------------

-- Plays name their track's artists but not the album's, so a compilation, or
-- an album with guests, looks like one album per artist. album_rows works out
-- who each album is by, only ever joining artists who share an album name:
--   1. "A feat. B" and "A & B" belong to A, when A is on the album too.
--   2. MusicBrainz's album artist wins, if the release's title matches. Clients
--      often attach some other release the song is on.
--   3. MIN_POOL or more other artists make a compilation, or are guests of
--      whoever has most of the album's plays over several tracks. Unrelated
--      singles share names too ("Stay", "Home"), but those are played for
--      their title track, which compilations rarely have.
local MIN_POOL = 4

-- Names that many artists have given an album of their own.
local GENERIC_NAMES = "'greatest hits', 'the greatest hits', 'best of', 'the best of', 'the collection',"
  .. " 'christmas', 'merry christmas', 'singles', 'spotify singles', 'live', 'remixes', 'demos'"

-- An album name without its edition: "Rare (Deluxe)" and "Rare - EP" are "rare".
local function base_name(column)
  return "regexp_replace(lower(" .. column .. "), '\\s+[-–(\\[].*$', '')"
end

local function title_key(column)
  return "regexp_replace(" .. base_name(column) .. ", '[^[:alnum:]]+', '', 'g')"
end

-- CTEs ending in `credited`: a row per (album, artist) among the plays in
-- `plays` (a FROM and WHERE over teal_play_facts p), with `label`, the album's
-- artist. `pooled` rows got theirs from rule 3. With `borrow`, a row with no
-- release ID uses one from anyone's recent plays of that artist and album.
-- Recent means fewer than 50 plays are newer: without that limit, 10 of
-- 21 listeners checked got different covers or album artists. teal_facts_cover
-- finds the ID without reading the plays that have none.
-- IDs met for the first time wait in teal_releases for resolveReleases, which
-- the site calls in the background.
local function album_rows(plays, borrow)
  local same = same_name("q.artist", "n.artist") .. " AND " .. same_name("q.release_name", "n.release_name")
  local borrowed = borrow and [[ LEFT JOIN LATERAL (
      SELECT c.release_mbid FROM (
        SELECT q.release_mbid, q.played_at FROM teal_play_facts q
        WHERE ]] .. same .. [[ AND q.release_mbid IS NOT NULL
        ORDER BY q.played_at DESC LIMIT 1
      ) c WHERE (SELECT count(*) FROM (
        SELECT FROM teal_play_facts q WHERE ]] .. same .. [[ AND q.played_at > c.played_at LIMIT 50
      ) newer) < 50
    ) b ON n.mbid IS NULL]] or " CROSS JOIN (SELECT NULL::text AS release_mbid) b"
  return [[
    WITH spelled AS (
      SELECT p.release_name, p.artist, count(*) AS plays,
        mode() WITHIN GROUP (ORDER BY p.release_mbid) AS mbid,
        min(lower(p.track)) AS first_track, max(lower(p.track)) AS last_track
      ]] .. plays .. [[ AND p.release_name IS NOT NULL GROUP BY p.release_name, p.artist
    ), named AS (
      SELECT lower(release_name) AS album, lower(COALESCE(artist, '')) AS key,
        (array_agg(release_name ORDER BY plays DESC, release_name))[1] AS release_name,
        (array_agg(artist ORDER BY plays DESC, artist))[1] AS artist,
        (array_agg(mbid ORDER BY plays DESC, mbid) FILTER (WHERE mbid IS NOT NULL))[1] AS mbid,
        sum(plays)::bigint AS plays, min(first_track) AS first_track, max(last_track) AS last_track,
        count(*) OVER (PARTITION BY lower(release_name)) AS artists
      FROM spelled GROUP BY 1, 2
    ), shared AS MATERIALIZED (
      SELECT n.*, COALESCE(n.mbid, b.release_mbid) AS cover,
        lower(right(COALESCE(n.mbid, b.release_mbid), 36)) AS id
      FROM named n]] .. borrowed .. [[ WHERE n.artists > 1 AND n.key <> ''
    ), guests AS (
      -- Keeps everyone, guest or not. Postgres expects next to no guests, and
      -- would compare every artist with every guest to join them back on.
      SELECT DISTINCT ON (g.album, g.key) g.*,
        COALESCE(o.key, g.key) AS lead, COALESCE(o.artist, g.artist) AS lead_artist
      FROM shared g LEFT JOIN shared o ON o.album = g.album AND length(o.key) < length(g.key)
        AND starts_with(g.key, o.key)
        AND substr(g.key, length(o.key) + 1) ~ '^(,|;|/| & | and | x | × | with | feat| ft\M| \()'
      ORDER BY g.album, g.key, length(o.key)
    ), led AS (
      SELECT s.*,
        CASE WHEN ]] .. title_key("r.title") .. " = " .. title_key("s.release_name") .. [[ THEN r.artist END AS credit,
        starts_with(s.first_track, ]] .. base_name("s.release_name") .. [[)
          AND starts_with(s.last_track, ]] .. base_name("s.release_name") .. [[) AS title_track
      FROM guests s LEFT JOIN teal_releases r ON r.id = s.id
    ), leads AS (
      SELECT album, lead, max(lead_artist) AS name, sum(plays) AS plays, bool_and(title_track) AS title_track,
        (array_agg(credit ORDER BY plays DESC, credit) FILTER (WHERE credit IS NOT NULL))[1] AS credit,
        min(first_track) <> max(last_track)
          AND sum(plays) * 2 > sum(sum(plays)) OVER (PARTITION BY album) AS main
      FROM led GROUP BY album, lead
    ), joint AS (
      SELECT DISTINCT ON (album) album, COALESCE(credit, name) AS label
      FROM leads WHERE credit IS NOT NULL OR main
      GROUP BY album, 2 HAVING count(*) > 1 OR bool_or(main) OR lower(COALESCE(credit, name)) = 'various artists'
      ORDER BY album, sum(plays) DESC, 2
    ), pools AS (
      SELECT l.album, COALESCE(max(j.label), 'Various Artists') AS label
      FROM leads l LEFT JOIN joint j USING (album)
      WHERE (l.credit IS NULL OR l.credit = j.label) AND l.album NOT IN (]] .. GENERIC_NAMES .. [[)
      GROUP BY l.album HAVING count(*) FILTER (WHERE NOT l.title_track) >= ]] .. MIN_POOL .. [[

        AND count(*) FILTER (WHERE l.title_track) * 5 <= count(*)
    ), credited AS (
      SELECT n.album, n.key, n.release_name, n.artist, n.plays, COALESCE(d.cover, n.mbid) AS cover, d.id,
        COALESCE(l.credit, o.label, d.lead_artist, n.artist) AS label,
        l.credit IS NULL AND o.label IS NOT NULL AS pooled,
        l.credit IS NULL AND NOT l.title_track AS loose
      FROM named n LEFT JOIN led d USING (album, key)
        LEFT JOIN leads l ON l.album = d.album AND l.lead = d.lead
        LEFT JOIN pools o ON o.album = d.album AND NOT l.title_track
    ), queued AS (
      INSERT INTO teal_releases (id)
      SELECT c.id FROM credited c
      WHERE c.id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        AND NOT EXISTS (SELECT FROM teal_releases r WHERE r.id = c.id)
      GROUP BY c.id ORDER BY sum(c.plays) DESC LIMIT 500
      ON CONFLICT DO NOTHING
    )]]
end

-- True, or nil, when resolveReleases has something to look up.
local function pending_releases()
  return db.raw("SELECT 1 AS n FROM teal_releases WHERE checked_at = 0 LIMIT 1")[1] ~= nil or nil
end

-- How long music pages, and the album artists they rely on, stay cached.
local MUSIC_MAX_AGE = 900

-- album_of's answers by key. Relies on HappyView running each request in its own VM.
local albums = {}

-- The artists whose plays make up `artist`'s album `release`, as a JSON array
-- of lowercase names, and who the album is by. `artist` is the album's artist
-- or anyone on it. Someone only pooled into a compilation keeps to their own
-- plays: across every listener, one name can be many albums. A
-- compilation only one listener's plays add up to gets everyone it could mean.
local function album_of(artist, release)
  artist, release = plain(artist), plain(release)
  local key = "music:album:" .. string.lower(artist) .. "\31" .. string.lower(release)
  if albums[key] then return albums[key] end

  -- Built by hand on existing installations; without it this reads every play.
  local ready = db.raw([[SELECT 1 AS ok FROM pg_index
    WHERE indexrelid = to_regclass('teal_facts_album') AND indisvalid]])[1]
  if not ready then return nil end

  local cached = db.raw(
    "SELECT value FROM teal_site_cache WHERE key = $1 AND computed_at >= $2",
    { key, os.time() - MUSIC_MAX_AGE }
  )[1]
  if cached then
    albums[key] = json.decode(cached.value)
    return albums[key]
  end

  local args, bind = new_params()
  local plays = " FROM teal_play_facts p WHERE " .. same_name("p.release_name", bind(release))
  local name = "lower(" .. bind(artist) .. ")"
  local album = db.raw(album_rows(plays, false) .. [[, wanted AS (
      SELECT COALESCE((SELECT lower(label) FROM credited WHERE key = ]] .. name .. [[ AND NOT pooled), ]] .. name .. [[) AS label
    ), matched AS (
      SELECT c.*, lower(c.label) = w.label OR c.key = ]] .. name .. [[ AS exact, w.label AS wanted
      FROM credited c, wanted w
    ), members AS (
      SELECT * FROM matched WHERE exact
        OR (loose AND wanted = 'various artists' AND NOT EXISTS (SELECT FROM matched WHERE exact))
    )
    SELECT json_agg(key)::text AS members, count(*) AS count,
      (array_agg(label ORDER BY plays DESC) FILTER (WHERE lower(label) = wanted))[1] AS artist,
      bool_and(key <> wanted)::integer AS credit_only
    FROM members]], args)[1]
  local found = {}
  if album and (tonumber(album.count) or 0) > 0 then
    found = {
      members = album.members,
      count = tonumber(album.count),
      artist = str(album.artist) or artist,
      creditOnly = tonumber(album.credit_only) == 1,
    }
  end
  db.raw(
    [[INSERT INTO teal_site_cache (key, value, computed_at) VALUES ($1, $2, $3)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at]],
    { key, json.encode(found), os.time() }
  )
  albums[key] = found
  return found
end

-- A play counts towards its first artist only, as on the leaderboards, except
-- on an album, which has every play of it whoever the track is by.
local function music_filter(query, bind)
  local artist = plain(str(query.artist))
  if not artist then return "" end
  local track, release = plain(str(query.track)), plain(str(query.release))
  if release and not track then
    local album = album_of(artist, release)
    if album and album.members then
      return " AND " .. same_name("p.release_name", bind(release))
        .. " AND lower(p.artist) IN (SELECT json_array_elements_text(" .. bind(album.members) .. "::json))"
    end
  end
  local sql = " AND " .. same_name("p.artist", bind(artist))
  if track then sql = sql .. " AND " .. same_name("p.track", bind(track)) end
  if release then sql = sql .. " AND " .. same_name("p.release_name", bind(release)) end
  return sql
end

local function artists_of(record)
  local names = {}
  if type(record.artists) == "table" then
    for _, artist in ipairs(record.artists) do
      local name = type(artist) == "table" and str(artist.artistName or artist.name)
      if name then table.insert(names, name) end
    end
  end
  if #names == 0 and type(record.artistNames) == "table" then
    for _, name in ipairs(record.artistNames) do
      if str(name) then table.insert(names, name) end
    end
  end
  return toarray(names)
end

-- Each artist's MusicBrainz ID, aligned with artists_of ("" where there's
-- none); nil when no artist has one.
local function artist_ids_of(record)
  local ids, any = {}, false
  local function add(id)
    id = str(id) or ""
    if id ~= "" then any = true end
    table.insert(ids, id)
  end
  if type(record.artists) == "table" then
    for _, artist in ipairs(record.artists) do
      if type(artist) == "table" and str(artist.artistName or artist.name) then
        add(artist.artistMbId or artist.mbid)
      end
    end
  end
  if #ids == 0 and type(record.artistNames) == "table" then
    local legacy = type(record.artistMbIds) == "table" and record.artistMbIds or {}
    for i, name in ipairs(record.artistNames) do
      if str(name) then add(legacy[i]) end
    end
  end
  if not any then return nil end
  return toarray(ids)
end

local function play_of(uri, did, record)
  if type(record) == "string" then record = json.decode(record) end
  if type(record) ~= "table" then record = {} end
  return {
    uri = uri,
    did = did,
    trackName = str(record.trackName) or "Untitled",
    trackDiscriminant = str(record.trackDiscriminant),
    artists = artists_of(record),
    artistMbIds = artist_ids_of(record),
    releaseName = str(record.releaseName),
    releaseDiscriminant = str(record.releaseDiscriminant),
    releaseMbId = str(record.releaseMbId),
    recordingMbId = str(record.recordingMbId),
    isrc = str(record.isrc),
    duration = type(record.duration) == "number" and math.floor(record.duration) or nil,
    playedTime = str(record.playedTime),
    originUrl = str(record.originUri) or str(record.originUrl),
    musicService = str(record.musicServiceUri) or str(record.musicServiceBaseDomain),
    client = str(record.submissionClientAgent),
  }
end

-- Play times ---------------------------------------------------------------

local TID_ALPHABET = "234567abcdefghijklmnopqrstuvwxyz"

-- A TID rkey encodes when the record was written, in microseconds.
local function tid_time(key)
  if type(key) ~= "string" or #key ~= 13 then return nil end
  local n = 0
  for i = 1, 13 do
    local digit = string.find(TID_ALPHABET, string.sub(key, i, i), 1, true)
    if not digit then return nil end
    n = n * 32 + (digit - 1)
  end
  return (n >> 10) // 1000000
end

-- Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
local function days_from_civil(y, m, d)
  if m <= 2 then y = y - 1 end
  local era = y // 400
  local yoe = y - era * 400
  local doy = (153 * (m > 2 and m - 3 or m + 9) + 2) // 5 + d - 1
  return era * 146097 + yoe * 365 + yoe // 4 - yoe // 100 + doy - 719468
end

-- Unix seconds from playedTime, which clients write as ISO 8601 (with or
-- without a zone, which then means UTC) and occasionally as a Unix number.
-- A key-derived time can fall outside the range accepted for playedTime.
-- Let the pagination cursor carry those timestamps back unchanged.
local function parse_time(value, cursor)
  local n = tonumber(value)
  if n then
    if n > 1e11 then n = n / 1000 end
    if n > 946684800 and n < 4102444800 then return math.floor(n) end
    return nil
  end
  if type(value) ~= "string" then return nil end

  local y, mo, d, h, mi, s, rest =
    string.match(value, "^(%d%d%d%d)%-(%d%d)%-(%d%d)[Tt ](%d%d):(%d%d):?(%d*)(.*)$")
  if not y then return nil end
  y, mo, d, h, mi, s = tonumber(y), tonumber(mo), tonumber(d), tonumber(h), tonumber(mi), tonumber(s) or 0
  if (not cursor and (y < 2000 or y > 2100)) or mo < 1 or mo > 12 or d < 1 or d > 31 or h > 23 or mi > 59 or s > 60 then
    return nil
  end

  local t = days_from_civil(y, mo, d) * 86400 + h * 3600 + mi * 60 + s
  local sign, oh, om = string.match(rest, "([+-])(%d%d):?(%d%d)%s*$")
  if sign then
    local offset = tonumber(oh) * 3600 + tonumber(om) * 60
    t = sign == "+" and t - offset or t + offset
  end
  return t
end

-- Index maintenance ---------------------------------------------------------

local PLAY_COLLECTIONS = { ["fm.teal.feed.play"] = true, ["fm.teal.alpha.feed.play"] = true }

-- Copies one play into teal_listens. Called by the record script as plays are
-- indexed and by the edit procedure, so an edit shows without waiting for the
-- firehose to echo it back.
--
-- Adding or deleting a play writes its listener's teal_user_stats row, which is
-- how getActorStats knows to count again. Changing one doesn't, so this rewrites
-- the row in the same statement. The record script's action can't tell: backfills,
-- and a stable copy of an alpha play, arrive as creates. Postgres's count of rows
-- updated can (it needs track_counts, as autovacuum does), but may still include
-- the connection's last few transactions, so compare it before and after.
local function index_play(uri, did, rkey, collection, record)
  local play = play_of(uri, did, record)
  local played = parse_time(record and record.playedTime) or tid_time(rkey) or os.time()
  -- db.raw parameters are a Lua sequence, so absent values travel as "" and
  -- NULLIF turns them back into NULL. Booleans arrive as integers.
  with_schema(function()
    db.raw([[
      WITH before AS MATERIALIZED (
        SELECT pg_stat_get_xact_tuples_updated('teal_play_facts'::regclass) AS updated
      ), put AS (
        INSERT INTO teal_listens (did, rkey, uri, stable, played_at, track, artist, release_name, release_mbid)
        SELECT $1, $2, $3, $4::integer = 1, $5::bigint, $6, NULLIF($7, ''), NULLIF($8, ''), NULLIF($9, '')
        FROM before
        RETURNING pg_stat_get_xact_tuples_updated('teal_play_facts'::regclass)
          > (SELECT updated FROM before) AS changed
      )
      UPDATE teal_user_stats SET plays = plays WHERE did = $1 AND (SELECT changed FROM put)
    ]], {
      did, rkey, uri, collection == "fm.teal.feed.play" and 1 or 0, played, plain(play.trackName),
      plain(play.artists[1]) or "", plain(play.releaseName) or "", play.releaseMbId or "",
    })
  end)
end

-- Deletes by primary key, (did, rkey) from the URI; the uri check keeps a
-- delete in one play collection from removing its twin's row.
local function unindex_play(uri)
  local did, rkey = string.match(str(uri) or "", "^at://([^/]+)/[^/]+/([^/]+)$")
  if not did then return end
  with_schema(function()
    db.raw("DELETE FROM teal_listens WHERE listener_id = (SELECT id FROM teal_listeners WHERE did = $1) AND rkey = $2 AND uri = $3", { did, rkey, uri })
  end)
end

-- Procedures answer expected failures with { error, message } rather than
-- error(), which HappyView turns into a bare 500.
local function refuse(code, message)
  return { error = code, message = message }
end

-- The caller's play at uri and its twin in the other play collection (same
-- rkey), whichever exist; or nil and a refusal unless uri is the caller's play.
local function own_plays(uri)
  local owner, coll, key = string.match(str(uri) or "", "^at://([^/]+)/([^/]+)/([^/]+)$")
  if not owner or not PLAY_COLLECTIONS[coll] then
    return nil, refuse("InvalidRequest", "That isn't a play.")
  end
  if not caller_did or owner ~= caller_did then
    return nil, refuse("Forbidden", "You can only change your own plays.")
  end

  local found = {}
  for other in pairs(PLAY_COLLECTIONS) do
    local r = Record.load("at://" .. owner .. "/" .. other .. "/" .. key)
    if r then table.insert(found, { record = r, collection = other, rkey = key }) end
  end
  if #found == 0 then return nil, refuse("NotFound", "That play no longer exists.") end
  return found
end

-- Procedure input ------------------------------------------------------------

local function trimmed(value)
  if type(value) ~= "string" then return nil end
  value = string.match(value, "^%s*(.-)%s*$")
  if value == "" then return nil end
  return value
end

local UUID = "^" .. string.rep("%x", 8) .. "%-" .. string.rep("%x", 4) .. "%-"
  .. string.rep("%x", 4) .. "%-" .. string.rep("%x", 4) .. "%-" .. string.rep("%x", 12) .. "$"

-- An MBID from the input: nil when it wasn't sent, false to unlink, or
-- "mbid:<uuid>" as the play lexicons write it. Errors with a message when
-- it's neither empty nor an MBID.
local function mbid_input(value, what)
  if value == nil or value == json.null then return nil end
  if type(value) ~= "string" then error(what, 0) end
  value = string.lower(string.match(value, "^%s*(.-)%s*$"))
  if value == "" then return false end
  value = string.gsub(value, "^mbid:", "")
  if not string.match(value, UUID) then error(what, 0) end
  return "mbid:" .. value
end

-- Unix seconds from a query's since or until. Only the exact format iso()
-- writes will do: a bound read loosely, or skipped, would quietly return the
-- wrong plays.
local function time_bound(value)
  local seconds = type(value) == "string" and parse_time(value, true)
  if seconds and iso(seconds) == value then return seconds end
  return nil
end

-- The SQL for a query's optional since and until, or nil and a refusal. Answers
-- repeat both, so the site can tell that a script older than them ignored them.
local function range_filter(query, bind)
  local sql = ""
  for name, comparison in pairs({ since = ">=", ["until"] = "<" }) do
    if query[name] ~= nil then
      local seconds = time_bound(query[name])
      if not seconds then
        return nil, refuse("InvalidRequest", name .. " must be a UTC time like 2026-01-31T00:00:00Z.")
      end
      sql = sql .. " AND p.played_at " .. comparison .. " " .. bind(seconds)
    end
  end
  return sql
end

-- Libraries -----------------------------------------------------------------

-- FROM and WHERE for one account's plays in a query's since and until, or nil
-- and a refusal.
local function actor_plays(query, period, bind)
  local range, refused = range_filter(query, bind)
  if not range then return nil, refused end
  return " FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = "
    .. bind(query.did) .. ")" .. period_filter(period, bind) .. range
end

-- What `query` narrows an account's library to: { artist, track, release }, or
-- nil when it's all of it. Answers repeat it, so the site can tell that a
-- script older than it ignored it.
local function library_music(query)
  local artist = str(query.artist)
  if not artist then return nil end
  return { artist = artist, track = str(query.track), release = str(query.release) }
end

-- The SQL that narrows `period`'s plays, or the range's, to that music, and for
-- an album who it's by. An album is the one the account's own ranking has under
-- that name for the same plays, so both count the same ones; album_rows never
-- looks across album names, so reading only this one's gives the same answer.
-- One the ranking doesn't have, such as a compilation when only one of its
-- artists is in the range, uses the listener's all-time credit, then the public one. Only call this once
-- actor_plays has taken the range.
local function library_filter(query, period, bind)
  local music = library_music(query)
  if not music then return "" end
  if music.release and not music.track then
    local function credit(scope, window)
      local args, own = new_params()
      local plays = actor_plays(scope, window, own) .. " AND " .. same_name("p.release_name", own(plain(music.release)))
      return db.raw(album_rows(plays, true) .. [[
        SELECT json_agg(key)::text AS members, bool_and(key <> lower(label))::integer AS credit_only,
          (array_agg(label ORDER BY plays DESC, label))[1] AS artist
        FROM credited WHERE lower(label) = lower(]] .. own(plain(music.artist)) .. ")", args)[1]
    end
    local album = credit(query, period)
    -- A narrower range may have only one contributor to a compilation.
    -- Keep the listener's album membership before trying the public credit.
    if not (album and str(album.members)) and (query.since or query["until"] or period ~= "all") then
      album = credit({ did = query.did }, "all")
    end
    if album and str(album.members) then
      return " AND " .. same_name("p.release_name", bind(plain(music.release)))
        .. " AND lower(p.artist) IN (SELECT json_array_elements_text(" .. bind(album.members) .. "::json))",
        { artist = album.artist, creditOnly = tonumber(album.credit_only) == 1 or nil }
    end
    return music_filter(music, bind), album_of(music.artist, music.release) or {}
  end
  return music_filter(music, bind), {}
end
