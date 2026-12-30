# teal.fm site

The public teal.fm website: the landing page plus a leaderboard, everyone's
recent listens, and anyone's top artists, tracks and albums. It's a small
TanStack Start app on Cloudflare Workers that reads from a
[HappyView](https://happyview.dev) instance indexing teal plays.

```
browser ──▶ Worker (TanStack Start, SSR + server functions)
              ├─▶ HappyView  /xrpc/fm.teal.site.*   plays, leaderboards, stats
              ├─▶ Slingshot  resolveMiniDoc         handle → DID
              └─▶ Bluesky    app.bsky.actor.*       names and avatars
```

The browser talks to the Worker, plus a few public services: Bluesky's
typeahead in the search box, cover art from the Cover Art Archive, Jetstream
for the live "Just played" list, and MusicBrainz's web service in the listen
editor, for adding listens, and for covers: when a release has no artwork, its release group's is
shown instead, and only MusicBrainz knows which group that is. Signing in is
the exception that talks to HappyView directly (see below).

## Signing in

People sign in with their atproto account to add, edit, delete, or download
their own listens. The browser runs the OAuth flow with `@happyview/oauth-client-browser`
against a *public* HappyView API client, so the session (a DPoP key and
tokens) stays in that browser. It asks for `atproto` plus write access to the
two play collections only. Edits and deletes call two HappyView procedures,
`fm.teal.site.updatePlay` and `fm.teal.site.deletePlay`. Their scripts check
that the play is the caller's, write to the caller's PDS (both twins, when a
play is in both collections), and update the listening history straight away.

Listens added by hand go through a third, `fm.teal.site.createPlays`, which
takes up to 20 at a time and saves them in order to the stable collection. A
listen's record key is a TID made from when it was played and a hash of its
recording, so sending the same listen again changes nothing. The reply says how
many were saved, so after a failure the page retries only from there.

**Find duplicates** opens `/duplicates` from the account menu or your own
profile. The read-only `fm.teal.site.scanPlays` procedure checks up to 10,000
indexed listens per page, returning up to 500 candidates close in time or at a
page boundary. The browser groups distinct record keys within five seconds of
the newest play in a group. It compares MusicBrainz recording IDs, falling back
to the title, version and ordered artist names when an ID is missing. It skips
records without a usable playback time. Review links open each listen in a new
tab so the scan stays available.

Select groups to keep one listen from each. The suggestion favors more
complete metadata, then the earliest playback time. The confirmation lists
every deletion and lets you opt into copying missing recording and release
IDs, duration and ISRC when the other copies agree. Release IDs must match
the album name and edition. The chosen record keeps its time and source.

The signed-in `fm.teal.site.mergePlays` procedure checks ownership, distinct
record keys, playback times, track identity and the indexed CIDs of both
collections before writing. Each call handles one group and up to ten
deletions. It saves any additions to the chosen record before deleting the
other plays and their legacy twins. Writes to the PDS are sequential and
cannot be rolled back together. Stopping finishes the current batch. On an
error, scan again to see what remains before trying another cleanup.

**Download listens (ZIP)** fetches your public repository CAR directly from
your PDS without sending credentials. A browser worker checks the repository
DID and reads just the two Teal play collections. The ZIP contains JSON arrays
of up to 50,000 listens each, in descending record key order. Each entry has
the AT URI (`uri`), content ID (`cid`), and original play record (`value`).
The stable record wins when both collections contain the same key.

If the browser can't read the repository, **Download indexed listens (JSON)**
uses the authenticated `fm.teal.site.exportPlays` procedure to download the
listens HappyView has indexed as one JSON array. Either download can be
cancelled from the account menu. Signing out also cancels it.

Locally the site is an atproto loopback client, which needs no published
metadata but has to run on `127.0.0.1` (signing in from `localhost` moves you
there first) and comes back to `/` rather than `/oauth/callback`. Elsewhere
the PDS reads `/oauth-client-metadata.json`.

## HappyView

`happyview/` holds everything HappyView needs:

- `lexicons/`: both play collections (`fm.teal.feed.play` and the older
  `fm.teal.alpha.feed.play`) plus the site's queries.
- `scripts/play.lua`: a record script on both play collections. It copies each
  play into `teal_play_facts` via `teal_listens`. The stable copy wins over an
  alpha twin. Timestamps are Unix seconds internally and ISO 8601 at the API.
  HappyView retains each original JSON record.
- `storage/` holds the projection schema, migration and regression test.
  `teal_listeners` maps integer keys to DIDs. The `teal_listens` view rebuilds
  each URI from the DID, collection and original record key. Music indexes
  store 32-bit name hashes and timestamps. Queries check the full names too.
  Names are stored with plain punctuation (`plain` in `prelude.lua`), so rankings
  show `Don't` even when most records say `Don’t`. Listens show their record's.
- `scripts/fm.teal.site.*.lua`: the query and procedure handlers.
  Leaderboards are cached in `teal_site_cache` for 2 minutes to a day, depending
  on the period. A stale one is rebuilt by a HappyView job (`job.run:leaderboard`),
  which outlives the 30 s Cloudflare gives a background request. `fm.teal.site.getTopListenerArtists` keeps every artist's #1
  listener in `teal_top_listeners`, rebuilt from all plays at most daily.
  A transaction lock keeps slow refreshes from running overlapping scans
  and spilling multiple copies of the leaderboard to disk.
- `scripts/fm.teal.site.getActorHistory.lua`: someone's listens per hour, day,
  month or year of a range, for the library's chart. Postgres's own time zone
  data decides where local days start. Its Debian image lacks some old names
  browsers still use (`Asia/Calcutta`), which `src/lib/dateRange.ts` translates.
- `scripts/fm.teal.site.updatePlay.lua`, `scripts/fm.teal.site.deletePlay.lua`:
  the procedures behind editing and deleting your own listens.
- `scripts/fm.teal.site.createPlays.lua`: the procedure behind adding them by
  hand. Its records say `local:manual` for the music service and
  `fm.teal.site/1.0.0` for the client.
- `scripts/fm.teal.site.resolveReleases.lua`: looks up release IDs on
  MusicBrainz for their title and album artist, which it keeps in
  `teal_releases`. Queries queue the IDs they meet, and the site calls this
  in the background when some are waiting.
- `scripts/prelude.lua`: helpers shared by all of the above. `sync.ts`
  prepends it to each script, since the sandbox has no `require`.
- [`watchdog.ts`](happyview/watchdog.ts) runs every five minutes as the
  `happyview-watchdog` Railway Function. Keep it in HappyView’s US East region.
  It checks the latest play in `teal_play_facts` and probes every endpoint for
  recent Teal creations. It prefers Bluesky East, then West, then independent
  providers, using WebSocket handshake time within each group. Refresh the
  reviewed host list from [firehose.directory](https://firehose.directory/jetstreams.json)
  when new operators are added. Only add sources trusted to supply play records.

  After 15 minutes without progress across two checks, it checks replay from
  five minutes before the last play (or the saved cursor if earlier). It changes
  HappyView’s `JETSTREAM_URL` through Railway or restarts the current service
  if it is the only suitable Bluesky source. If no server can replay, it leaves
  the cursor alone. Check the logs promptly because HappyView skips cursors
  older than 72 hours. Three consecutive checks with a healthier preferred
  region allow a return. Changes have a 30-minute cooldown.

  The Function needs `DATABASE_URL`, `HAPPYVIEW_SERVICE_ID`, and a production
  `RAILWAY_PROJECT_TOKEN` with variable update and restart access. Railway
  provides the project and environment IDs. Override the intervals with
  `STALE_MINUTES` and `COOLDOWN_MINUTES`. Test with
  `bun test happyview/watchdog.test.ts` from this directory. Deploy only
  `watchdog.ts` to the Railway Function separately. `hv:sync` only updates
  HappyView's scripts and lexicons.

Fresh installations create the schema on first use. Before syncing these
scripts to a database with the legacy `teal_plays` table, follow the
[online migration](happyview/storage/README.md).

### Local

```sh
docker compose -f happyview/compose.yaml up -d
docker compose -f happyview/compose.yaml exec -T postgres psql -U happyview < happyview/dev-admin.sql
export HAPPYVIEW_ADMIN_KEY=hv_local_development_only

# Scripts and lexicons, without crawling the whole network…
pnpm hv:sync --no-backfill
# …then a few accounts' history.
pnpm hv:sync backfill alice.bsky.social did:plc:...

# The site's API client and its sign-in client; paste the output into .dev.vars
# (see .dev.vars.example).
pnpm hv:sync client http://localhost:3005
pnpm hv:sync login-client http://localhost:3005
pnpm dev   # http://127.0.0.1:3005
```

After changing `getActorStats` or `album_rows`, check a profile's counts against
its rankings with [`happyview/actorStats.test.ts`](happyview/actorStats.test.ts).
[`happyview/albumRows.test.ts`](happyview/albumRows.test.ts) checks which release
ID an album without one borrows, and
[`happyview/actorCounts.test.ts`](happyview/actorCounts.test.ts) when a profile's
all-time counts are reused. Raise `COUNTS_VERSION` in `getActorStats` if what its
artist or track counts include changes.

### Production

- **Site:** the `teal-site` Worker on Cloudflare, serving `teal.fm` (a custom
  domain in `wrangler.jsonc`) with Smart Placement.
- **Deploys:** Workers Builds deploys every push to `main` that touches
  `apps/site/` or `pnpm-lock.yaml`. It installs only this app
  (`SKIP_DEPENDENCY_INSTALL=1`, then `pnpm install --filter "@teal/site..."
  --ignore-scripts`), builds it, runs `node happyview/sync.ts --no-backfill`
  against `view.teal.fm`, then `wrangler deploy`. Its `HAPPYVIEW_ADMIN_KEY`
  build secret is a key that can only change lexicons and scripts. Build logs
  are under the Worker's Deployments tab in the Cloudflare dashboard. Pushes
  to other branches run `wrangler versions upload` instead, which uploads a
  version without deploying it and comments its preview URL on the PR. `happyview/sync.ts`
  skips itself on those builds (it checks `WORKERS_CI_BRANCH`), so a branch
  never changes production HappyView. To deploy
  by hand, run `pnpm deploy`, deleting `dist/server/.dev.vars` first (the Vite
  plugin copies it there for `vite preview`).
- **HappyView:** the `teal-happyview` Railway project, at `https://view.teal.fm`.
  It runs the pinned `ghcr.io/gamesgamesgamesgamesgames/happyview:2.17.6`
  image (the loopback sign-in fix relies on how this version builds client
  IDs) against Railway Postgres, which has daily and weekly backups. Railway
  Postgres allows 100 connections, so HappyView's pools are sized to fit:
  `DATABASE_MAX_CONNECTIONS=24` and `BACKFILL_CONCURRENT_RESOLUTION=30`, for a
  64-connection backfill pool.
- **Postgres tuning:** the container is capped at 4 GB. Railway bills for the
  page cache too, and it grows to fill any cap, but at 2 GB a profile's first
  load took about 2.6 times as long. The cap changes without a restart. Keep it
  at 4 GB for a backfill, whose extra connections could run a smaller one out of
  memory. Postgres is tuned with `ALTER SYSTEM`, which the Railway image keeps
  across restarts:
  `shared_buffers=512MB`, `effective_cache_size=1280MB`, `work_mem=32MB`,
  `maintenance_work_mem=256MB`, `autovacuum_work_mem=128MB`, `jit=off`,
  `checkpoint_timeout=15min`, `max_wal_size=4GB`, `wal_compression=lz4` and
  `track_io_timing=on`. `teal_play_facts` and `happyview_records` vacuum after 1% new
  rows rather than 20%. Railway treats hand-set config as outside its support.
- **Keys:** the super user is the site owner's DID, and the sync API key is in
  `.prod.vars` (gitignored). Sync against production with
  `set -a; . ./.prod.vars; set +a; pnpm hv:sync`. The Worker's
  `HAPPYVIEW_CLIENT_KEY` and `HAPPYVIEW_CLIENT_SECRET` are Worker secrets; the
  public `HAPPYVIEW_LOGIN_CLIENT_KEY` is a var in `wrangler.jsonc`.
- **Rollback:** the old landing page is still the `teal-landing` Pages project.
  Detach `teal.fm` from the Worker and point it back there.

Re-run `pnpm hv:sync` whenever a lexicon or script changes. If `play.lua`
changes how it fills `teal_play_facts`, backfill again to rebuild existing rows.

## Pages

- `/`: the logo, handle search, the leaderboard (today, this week, this month
  or all time), the latest listens, and then the old landing page.
- `/profile/$handle`: how many listens, artists, albums and tracks someone has,
  all time and in a period, their top artists, tracks and albums for it, and
  their listens, paged. Each count is the length of its ranking. All-time ones
  are cached for 15 minutes, because they read all of someone's plays. Above them, a badge for each artist
  they're the all-time #1 listener of: the three with the most listeners,
  then the rest behind "View all", with a tally first past ten. Only artists
  with at least three listeners count, and a tie goes to whoever listened
  first (as in the artist page's top listeners).
- `/profile/$handle/library`: the same person's listens between any two days:
  a chart, how many listens, artists, albums and tracks, and the whole of each
  ranking, all for one date range. It opens on the last 30 days.
  `?range=7d|30d|90d|180d|365d|all` moves with today; `?from=2026-05-01&to=2026-05-03`
  is fixed, with both days included and either left out. `tab` is `artists`,
  `albums` or `tracks`. A bar in the chart links to just its year, month or day.
  Days are calendar days in the time zone of whoever is looking, so a shared
  link means the same dates for everyone, not the same instants. The server
  can't know that time zone, so it renders only whose library it is, and the
  browser works out the UTC bounds and loads the rest. HappyView's answers repeat
  the bounds they used, and the site refuses one that doesn't match: scripts from
  before this page ignore them. A date that isn't real, or a from after the to,
  gets a message instead of listens.
  Rankings and listen rows keep the dates and open this listener's library under
  `/artist/$artist`, `/album/$artist/$album` or `/track/$artist/$track`.
  Tracks opened from an album count only that album (`?album=…`) until
  you choose Show all. Signed-in visitors can also open their own history
  with Me beside Recent listens or View in your library under the title. To check counts against local
  HappyView, see `happyview/library.test.ts`.
- `/artist/$artist`, `/track/$artist/$track`, `/album/$artist/$album`: who
  listens to it most, its top tracks and albums, and its latest listens. Music
  is found by name, in any case and with typographic or plain punctuation
  (`Don’t` or `Don't`), and a play counts towards its first artist only. Names
  outside libraries link here.
  Albums are the exception. Plays don't say who an album is by, so
  `album_rows` in `prelude.lua` works it out from guest credits, MusicBrainz,
  and how many artists share the album. A compilation is one album by Various
  Artists on profiles and has one page.
- `/listens`: everyone's listens, newest first, paged.
- `/listen/$actor/$rkey`: one listen, by the listener's handle or DID and the
  play's record key, so anything can link to a listen. It reads the record from
  the listener's repo through Slingshot (stable collection first, then alpha),
  so it works before HappyView has indexed the play. Every list's timestamps
  link here.
- `/add`: adds listens by hand, for CDs, records and tapes. Find an album on
  MusicBrainz (`?album=` is its release group), pick an edition (`?release=`),
  untick what you didn't hear, and say when you finished or started. Tracks are
  timed back to back; one with no known length gets three minutes in the
  timing, and no length on its listen. It's in the account menu.
- `/oauth/callback`, `/oauth-client-metadata.json`: sign-in.

Signed in, your own listens get an edit button on every list and on their
own page. Besides the names, the editor links a listen to a MusicBrainz
recording, release and artists: search by name, or paste an MBID or a
musicbrainz.org link (a release group's link lists its releases). A play's
ISRC suggests its recording, and a linked recording suggests its releases.
Picking a recording also takes its title and credited artists. The browser
calls MusicBrainz directly, a little over a second between requests, which
is its rate limit per IP. The live list
pauses (and drops its Jetstream socket) when you press its Live badge.

If HappyView is down, the home page still renders without the leaderboard.
