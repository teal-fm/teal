local FORMATS = {
  hour = 'YYYY-MM-DD"T"HH24',
  day = "YYYY-MM-DD",
  month = "YYYY-MM",
  year = "YYYY",
}

local function unit_for(days)
  if days <= 1 then return "hour" end
  if days <= 45 then return "day" end
  if days <= 800 then return "month" end
  return "year"
end

function handle()
  local actor = str(params.did)
  if not actor then return refuse("InvalidRequest", "did is required") end
  -- AT TIME ZONE would also take made-up POSIX zones, such as Foo/Bar+5.
  local zone = str(params.timeZone)
  if not zone or not db.raw("SELECT 1 AS ok FROM pg_timezone_names WHERE name = $1", { zone })[1] then
    return refuse("InvalidRequest", "timeZone must be an IANA time zone, like Europe/Paris.")
  end

  return with_schema(function()
    local args, bind = new_params()
    local mine = " FROM teal_play_facts p WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = "
      .. bind(actor) .. ")" .. period_filter("all", bind)
    local range, refused = range_filter(params, bind)
    if not range then return refused end
    mine = mine .. range

    local answer = {
      did = actor,
      since = params.since,
      ["until"] = params["until"],
      timeZone = zone,
      unit = "day",
      days = 0,
      plays = 0,
      buckets = toarray({}),
    }

    -- An open range starts at the first play. One that runs past now stops
    -- there, or at the last play, which can be a few minutes ahead.
    local ends = db.raw("SELECT min(p.played_at) AS first, max(p.played_at) AS last" .. mine, args)[1]
    local now = os.time()
    local first = time_bound(params.since) or tonumber(ends.first)
    local last = time_bound(params["until"])
    last = last and last - 1 or now
    if last > now then last = math.max(now, tonumber(ends.last) or now) end
    if not first or first > last then return answer end

    local days = tonumber(db.raw(
      [[SELECT (to_timestamp($1::bigint) AT TIME ZONE $3)::date
        - (to_timestamp($2::bigint) AT TIME ZONE $3)::date + 1 AS days]],
      { last, first, zone }
    )[1].days)
    local unit = unit_for(days)

    -- Counts per quarter of an hour first, which every time zone's hours are
    -- made of, so that few times need converting. When clocks go back, the
    -- hour that happens twice is one bucket.
    local from, to, tz = bind(first), bind(last), bind(zone)
    local rows = db.raw([[
      WITH quarters AS (
        SELECT p.played_at / 900 AS quarter, count(*) AS plays]] .. mine .. [[ GROUP BY 1
      ), counted AS (
        SELECT date_trunc(']] .. unit .. [[', to_timestamp(quarter * 900) AT TIME ZONE ]] .. tz .. [[) AS at,
          sum(plays)::bigint AS plays
        FROM quarters GROUP BY 1
      )
      SELECT to_char(s.at, ']] .. FORMATS[unit] .. [[') AS start, COALESCE(c.plays, 0) AS plays
      FROM generate_series(
        date_trunc(']] .. unit .. [[', to_timestamp(]] .. from .. [[::bigint) AT TIME ZONE ]] .. tz .. [[),
        to_timestamp(]] .. to .. [[::bigint) AT TIME ZONE ]] .. tz .. [[,
        interval '1 ]] .. unit .. [['
      ) s(at) LEFT JOIN counted c USING (at) ORDER BY s.at]], args)

    for _, row in ipairs(rows) do answer.plays = answer.plays + row.plays end
    answer.unit = unit
    answer.days = days
    answer.buckets = toarray(rows)
    return answer
  end)
end
