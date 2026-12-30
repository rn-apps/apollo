# Cutover

The first use of apollo on the real library, then daily use and the retirement
of the old app. You, the owner of the library, do every step. Do not change the
order. Skip a step only where the page says so, and record it.

## Stop rules

Stop, quit apollo (Ctrl-C) and Music.app, and record what happened when:

- a manifest differs where the step does not say it will;
- a job fails, except where the step says it will;
- an undo is refused;
- a value or file is not what was there before;
- anything is unclear.

To restore one file that is still at its old path:

```bash
ditto "$BACKUP/Library/<path>" "$HOME/Music/Library/<path>"
```

To restore everything, rename `~/Music/Library` aside (never delete it), then:

```bash
ditto "$BACKUP/Library" "$HOME/Music/Library"
```

Do not go on until the fault is recorded as a story and fixed. Then:

- **In parts A to D**, restore everything, rename `~/apollo-cutover/state` aside
  so that apollo starts afresh, and restart from part B.
- **In part E**, do not restore everything: the backup does not have your later
  edits. Undo the change in History, or restore only the damaged files, then
  start the 14 days again.

## Record

Keep `~/apollo-cutover/record.md`, outside the repository. For each step write
the date, pass or fail, the evidence the step names, and notes.

## Terminals

Replace `<external disk>` with the name of your backup disk. Run this once in
every terminal you use, and run every `task` command from the repository root:

```bash
export CUT="$HOME/apollo-cutover"; export BACKUP="/Volumes/<external disk>/apollo-backup"
export APOLLO_LIBRARY_ROOT="$HOME/Music/Library"; export APOLLO_STATE_DIR="$CUT/state"
mkdir -p "$CUT"
manifest() { (cd "$1" && find . -type f ! -name .DS_Store -print0 | sort -z | xargs -0 shasum -a 256); }
```

The state folder is outside the repository, so that cleaning the repository
cannot delete the audit log or the trash. These exports override `.env`.

`task dev:all` keeps its terminal busy: run every other command in a second one.

## Part A — prepare

1. The S15.1 gates pass on a copy of the library, never the library itself: run
   the commands under
   [F15.1 acceptance](../specs/epics/E11-E20/E15-acceptance-and-cutover/F15.1-gates-on-a-copy.md#acceptance).
   Evidence: the reports.

1. In Music.app Settings, turn Sync Library off, and under Files turn off "Keep
   Music Media folder organized" and "Copy files to Music Media folder when
   adding to library", so that Music.app moves or copies nothing. Quit
   Music.app and the old apollo.

1. Check that the backup disk has room for a second copy of the library. Back up
   the library and Music.app's own database:

    ```bash
    ditto "$APOLLO_LIBRARY_ROOT" "$BACKUP/Library"
    ditto "$HOME/Music/Music" "$BACKUP/Music"
    ```

1. Verify the backup. The last command prints nothing; stop if it prints
   anything.

    ```bash
    manifest "$APOLLO_LIBRARY_ROOT" > "$CUT/baseline.sha256"
    manifest "$BACKUP/Library" > "$CUT/backup.sha256"
    diff "$CUT/baseline.sha256" "$CUT/backup.sha256"
    ```

1. Keep the backup until the last step of part E. Do not use "Prune history" or
   "Empty trash" (both on the Maintenance page) before then.

## Part B — read only

1. Run the two gates that only read the library. They keep their own files in a
   temporary folder, and fail if the library changed. (`library_mutation` is
   only the name of the test group.)

    ```bash
    APOLLO_GATE_LIBRARY="$APOLLO_LIBRARY_ROOT" APOLLO_GATE_OUT="$CUT/real" task test -- -m library_mutation -k "fidelity or rescan"
    ```

    Read `$CUT/real/path-fidelity.md`. For each unaccepted move decide: a fault
    (stop), or accepted. Add an accepted one with a one-line reason to
    `$CUT/real/path_exceptions.yaml` and run the command again. The path is the
    one left of the arrow in the report:

    ```yaml
    exceptions:
      - path: "Jazz/Some Artist/Some Album/Some Title.mp3"
        reason: "why it may stay where it is"
    ```

    List the refused tracks in the record.

1. Run `task dev:all` and open <http://localhost:4210>. On the Settings page,
   "Library folder" is the real one, "State folder" is
   `~/apollo-cutover/state`, "iCloud Sync Library" is Off, and under
   Capabilities "Edit the library" is Available. Stop otherwise.

1. On the Jobs page press "Scan library". When the `scan` job shows succeeded,
   compare "Tracks" on the Settings page with:

    ```bash
    find "$APOLLO_LIBRARY_ROOT" -type f | grep -ciE '\.(mp3|m4a|flac|aac|alac|wav|aiff|ogg|opus)$'
    ```

    Explain any difference. apollo does not scan folders named `mp3.out`.

1. Browse Songs, Albums, Genres, Composers, Artists and Search, and scroll the
   whole Songs list. Play ten tracks of different formats (click a row, then
   "Play" in the panel beside the list). Open Errors.

1. The library has not changed. This prints nothing; stop if it does not:

    ```bash
    manifest "$APOLLO_LIBRARY_ROOT" | diff "$CUT/baseline.sha256" -
    ```

## Part C — first changes, each undone

Choose a track and an album that you can safely change, and note their paths.
For each step: apply, check the result in apollo and in Finder, undo (steps 9
and 10 have nothing to undo), check again, then compare the library with its
last good manifest:

```bash
manifest "$APOLLO_LIBRARY_ROOT" | diff "$CUT/last-good.sha256" -
```

Before step 1, start from the baseline:

```bash
cp "$CUT/baseline.sha256" "$CUT/last-good.sha256"
```

Each change shows a preview first: press "Apply". To undo:

- After saving one track's tags or artwork, or relocating, the message that
  appears has "Undo".
- After a bulk edit, an album change, a trim or a replace, and whenever the
  message is gone, open History and press "Undo" on the change's row.

An undo shows its own preview: press "Apply", and wait until its job succeeds
before you check.

Allowed after undo:

- Steps 1 to 4 may show the touched files as changed (tags rewritten), but tags,
  artwork and path are as before, and this prints the same for the file and
  for its copy under `$BACKUP/Library`:

    ```bash
    ffmpeg -v error -i "<full path of the file>" -map 0:a -c copy -f md5 -
    ```

    Once all of that is so, save the new state, or every later step would show
    these files again:

    ```bash
    manifest "$APOLLO_LIBRARY_ROOT" > "$CUT/last-good.sha256"
    ```

- Steps 5 to 10 end with no difference at all.

No step may show any other file.

To edit one track, double-click it on Songs.

1. Edit one track's "Grouping" and press "Save".

1. Edit one track's "Genres": remove the first genre and add another, then press
   "Save". The preview shows the move as "File"; the file moves and returns.

1. Change one track's artwork (Artwork tab, "Replace artwork"), then one album's
   (open the album, "Edit album", Artwork tab, "Replace artwork").

1. Bulk edit "Grouping" on one album: open the album, select all its tracks,
   press "Edit" with the count, fill in "Grouping" and press "Save".

1. Trim one track: Trim tab, move Start or End, press "Trim".

1. Replace one track with a better file you own, kept outside the library and
   the state folder: Replace tab, give its path in "Source path or URL", press
   "Check quality", then "Replace".

1. Relocate one track that Errors reports as misplaced: choose "Path mismatch",
   select the track and press "Relocate 1". Skip and record when there is
   none.

1. Put one new file in the inbox: on Inbox, "Import file or folder", give its
   path, press "Import 1 file". Select it, press "Promote 1", clear "Add to
   Music.app" (it starts ticked), press "Promote 1", then "Undo".

1. Kill and restart:

    1. On Errors press "Re-check all". On Jobs press "Pause", then "Scan
       library"; the scan waits. Go on while the check is still running. If it
       ends first, press "Resume" and do this step again.

    1. In the second terminal, kill the API without letting it shut down:

        ```bash
        kill -9 $(lsof -ti tcp:8010 -sTCP:LISTEN)
        ```

        Ctrl-C alone would cancel the job, not interrupt it.

    1. Press Ctrl-C in the first terminal if it is still running, and start
       `task dev:all` again. On Jobs the `check` job shows failed, "interrupted
       by restart", the `scan` job is pending and the worker shows "1 held".
       Nothing runs until "Resume", and the comparison prints nothing.

    1. Press "Resume" and wait for the scan. Then press "Re-check all" on Errors,
       and "Cancel" on that job on Jobs: it shows cancelled.

1. On Inbox press "Download", give one address of something you are allowed to
   download, and press "Queue downloads". When it has arrived, select it and
   press "Discard 1". The file goes to apollo's trash.

## Part D — Music.app

1. Open Music.app, Sync Library still off.

    1. In apollo, on Playlists press "New playlist" and create a test playlist.
       On Songs select two tracks, press "Add to playlist" and add them to it.

    1. Open the playlist, press "Export M3U8", then "Send to Music.app". If macOS
       asks to let the app control Music, allow it. A push cannot be undone
       from apollo: delete the playlist in Music.app.

    1. On the Apple Music page press "Import playlists" and "Import statistics",
       and check a few counts by eye.

1. Compare the library with its last good manifest, as in part C. It prints
   nothing.

1. **Not available: skip and record.** Moving a file in Music.app when a tag
   edit moves it on disk. Leave `APOLLO_APPLE_RELOCATION_VERIFIED` unset.
   Editing a tag that is part of the path, such as the first genre, moves the
   file but does not tell Music.app, even with that variable set. Music.app
   then cannot find the track until you undo the edit or locate the file by
   hand in Music.app.

1. Sign and date the record (S15.2.2 is done).

## Part E — daily use, then retire the old app (S15.3.1)

1. Use only apollo for 14 days. Before each session run the block under
   [Terminals](#terminals), or put `APOLLO_LIBRARY_ROOT` and
   `APOLLO_STATE_DIR`, with full paths, in `.env`. An edit that moves a file
   breaks Music.app's link to it (part D, the step not available).

1. Log each day in the record: what you did, what was missing or wrong. A change
   that loses or damages data stops use and restarts the 14 days after the
   fix, as the stop rules say. File every gap as a feature or story on the
   epic that owns it.

1. After 14 days with no open data-loss fault, run part B step 1 again. It
   passes when the command succeeds and the report has no unaccepted move.
   Keep `$APOLLO_STATE_DIR` and the backup.

1. Retire the old repository: check that no scheduled task, login item or
   shortcut starts it and that no apollo process of it is running; add to its
   README that this repository replaces it; commit, push and archive it on its
   host, if it has one. Move its folder to where you keep archives. Delete
   nothing.

1. Decide when to drop the backup; record the date.
