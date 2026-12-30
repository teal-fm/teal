# Compact listening history

HappyView owns the original records in `happyview_records`. Only the site's
derived data changes. A fresh install gets the SQL in this directory from
`sync.ts`. The `-- next` lines delimit individual statements for HappyView.

## Album pages on an existing site

Album pages find every artist on an album through `teal_facts_album`. Fresh
installs create it. On an existing site, build it by hand, outside a
transaction, before deploying the scripts. Until it's there and valid, album
pages show one artist's plays, as they did before, and a compilation's page is
not found.

```sql
CREATE INDEX CONCURRENTLY teal_facts_album ON teal_play_facts
  (hashtext(lower(release_name)), played_at DESC) WHERE release_name IS NOT NULL;
```

## Covers on an existing site

Lists of plays borrow a missing cover from another play of the same album,
found through `teal_facts_cover`. Fresh installs create it. On an existing
site, build it by hand, outside a transaction, before or after deploying the
scripts. Covers are the same without it, but an album nobody has linked to a
release is slow to list.

```sql
CREATE INDEX CONCURRENTLY teal_facts_cover ON teal_play_facts
  (hashtext(lower(artist)), hashtext(lower(release_name)), played_at DESC)
  WHERE release_name IS NOT NULL AND release_mbid IS NOT NULL;
```

Check that it's valid. This should return `t`:

```sql
SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass('teal_facts_cover');
```

A build that fails or is cancelled leaves an invalid index, which `\di` still
lists. Writes pay for it, but no query uses it. Drop it, then build it again.
The same statement removes a working index, with no other change needed:

```sql
DROP INDEX CONCURRENTLY IF EXISTS teal_facts_cover;
```

## Plain punctuation on an existing site

The scripts store and look up names with plain quotes, hyphens and ellipses, so
"Don’t" and "Don't" are one album. Rows from before that need rewriting. Run
this straight **after** deploying the scripts. Until it finishes, older listens
with typographic names are missing from their artist, album and track pages.

```sh
psql -X -f plain-names.sql
```

It commits after each listener, and can be stopped and run again.

## Upgrade an existing site

Run the SQL files below with `psql -X -v ON_ERROR_STOP=1 -f <file>` from this
directory, in order. Use the schema that owns the existing site tables. Keep
the old scripts running through step 4. Avoid other deploys during the move.

1. Check backups, available disk for both copies, index sorts and WAL, and
   that `teal_user_stats` covers all DIDs. Run `tables.sql`, then
   `migrate/capture.sql`. The trigger records changed keys while the old
   table continues to serve traffic.
2. Run `migrate/copy.sql`. It compares every field of each copied row
   against one snapshot, then compares both counts. Any mismatch rolls back
   the copy. Leave capture enabled if retrying.
3. Run `indexes.sql` on the inactive table, monitoring free space between
   builds. Run `ANALYZE teal_listeners; ANALYZE teal_play_facts;` then
   `writes.sql`.
4. Run `migrate/mirror.sql` then `migrate/replay.sql` outside a transaction.
   New writes now update both projections atomically. Replay locks out
   writers briefly for each batch of 50 keys. A retry resumes with the
   unprocessed keys. Run `migrate/check.sql` and check the query plans.
5. Sync the scripts with `node sync.ts --no-backfill` from the parent
   directory. Check artist, track, album and account history, cursor pages,
   rankings, live ingestion and script errors. If you run `happyview-watchdog`,
   deploy [watchdog.ts](../watchdog.ts) to that Railway Function separately
   while both tables receive writes. Run it once and check that the
   `newest` row in `teal_watchdog` advances with new plays. To roll back
   before switching, restore the previous scripts and watchdog together.
6. Once all writers use the new scripts, run `migrate/switch.sql` to move
   writes and counting together. Confirm new plays are visible, then run
   `migrate/check.sql` again. Keep using the new scripts after this step.
   The legacy table is now frozen. Rolling back would require rebuilding
   it from `teal_listens` before re-enabling legacy writes.
7. After verifying the new projection, run `migrate/retire.sql` to remove
   only the old derived table and migration objects. Check disk usage and
   confirm there are no invalid indexes.

Run `psql -X -f test.sql` in a disposable database to exercise the migration,
including edits during the copy, deletes, stable and alpha precedence,
duplicate writes, and account counts.
