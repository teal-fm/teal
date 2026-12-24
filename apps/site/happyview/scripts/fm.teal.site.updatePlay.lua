-- Fixes the track, artists or release on one of the caller's plays, and what
-- MusicBrainz recording, release and artists it's linked to, in both play
-- collections when the play has an alpha twin. An ID that isn't sent stays as
-- it is (an artist's, only while the artist keeps their name); an empty one
-- unlinks. Ditto for track and release discriminants.
function handle()
  local edit, invalid = play_edit(input)
  if not edit then return invalid end

  local plays, refusal = own_plays(input.uri)
  if not plays then return refusal end

  local result
  for _, play in ipairs(plays) do
    local r = play.record
    local ids = {}
    if type(r.artists) == "table" then
      for _, artist in ipairs(r.artists) do
        if type(artist) == "table" and artist.artistName then ids[artist.artistName] = artist.artistMbId end
      end
    end

    local artists = {}
    for _, artist in ipairs(edit.artists) do
      local id = artist.mbid
      if id == nil then id = ids[artist.name] end
      table.insert(artists, { artistName = artist.name, artistMbId = id or nil })
    end

    -- A track ID names a recording on one release, so it goes when either changes.
    local relinked = false
    if edit.recording ~= nil then
      local id = edit.recording or nil
      relinked = relinked or differs(id, r.recordingMbId)
      r.recordingMbId = id
    end
    if edit.release ~= nil then
      local id = edit.release or nil
      relinked = relinked or differs(id, r.releaseMbId)
      r.releaseMbId = id
    end
    if relinked then r.trackMbId = nil end

    r.trackName = edit.track
    r.releaseName = edit.releaseName
    if input.trackDiscriminant ~= nil then
      r.trackDiscriminant = edit.trackDiscriminant
    end
    if input.releaseDiscriminant ~= nil then
      r.releaseDiscriminant = edit.releaseDiscriminant
    end
    r.artists = #artists > 0 and artists or nil
    -- The older flat fields would contradict the edit, so they go.
    r.artistNames = nil
    r.artistMbIds = nil
    r:save()

    -- A plain table, since play_of only reads tables.
    index_play(r._uri, caller_did, play.rkey, play.collection, {
      trackName = edit.track, releaseName = edit.releaseName, artists = artists,
      playedTime = r.playedTime, releaseMbId = r.releaseMbId,
    })
    if r._uri == input.uri then result = { uri = r._uri, cid = r._cid } end
  end
  return result or { uri = input.uri }
end
