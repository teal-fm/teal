-- The signed-in listener's whole history, including alpha-only plays.
-- teal_listens selects the stable twin and has a unique (listener_id, rkey)
-- index, so edits to playedTime can't move a play across the cursor.
function handle()
  if not str(caller_did) then return refuse("Forbidden", "Sign in to export your listens.") end

  local limit = 500
  local args, bind = new_params()
  local sql = [[SELECT p.uri, r.cid, r.record
    FROM teal_listens p JOIN happyview_records r ON r.uri = p.uri
    WHERE p.listener_id = (SELECT id FROM teal_listeners WHERE did = ]] .. bind(caller_did) .. ")"
  local cursor = str(input.cursor)
  if cursor then sql = sql .. " AND p.rkey < " .. bind(cursor) end

  local rows = with_schema(function()
    return db.raw(sql .. " ORDER BY p.rkey DESC LIMIT " .. limit, args)
  end)
  return {
    plays = toarray(rows),
    cursor = #rows == limit and string.match(rows[limit].uri, "([^/]+)$") or nil,
  }
end
