# Update Log

## Unreleased

- Case detail page rebuilt: a title row (back, case name, last result, a "Flaky" badge; Run ▾ / Record / Edit / ⋯), four tabs with their own addresses (Steps / Runs / Config / Version history — `?tab=`), an info line (folder, priority, entry URL, credential, tags, "Modified … by …") and a step list that can overlay the results of the last run — click a step that has a result to open it at that step in the run result page. The "⋯" menu has Duplicate, Export spec, Publish to team / Sync from team, Enable / Disable and Delete case. The page now sits under the module's top bar like the other tabs, and opening a case that no longer exists shows an in-page "Case not found" state instead of a toast and a redirect.
- Case detail, editing: Edit (or "Edit info", or Record) turns the page into an edit mode — the info line becomes a form and the Steps tab becomes the step editor, with Cancel / Save pinned at the bottom; Run ▾, Record, Edit and "⋯" are hidden while editing. If the case was changed elsewhere (another window, the AI) while you were editing, Save says so and only a second Save overwrites that change.
- Case config gets a form under the Config tab (editable in edit mode; read-only for team-published cases): Run (stop on failure, retries, "Screenshot every step"), Browser (viewport, locale, time zone), Variables, Datasets, Network mocks and HAR (record network traffic to HAR on every run; list the recorded files and "Replay and run"). When the case records HAR, the Run ▾ menu lists the recorded files to replay as well. "View JSON" and "Paste JSON to import" remain for keys the form does not cover.
- Version history gets its viewer: pick a version to see the step-by-step and info changes against the previous version, and "Roll back to this version" after a confirmation — content only (credential, enabled state, folder and priority are kept); the latest 100 versions are kept per case.
- "Screenshot every step" (a switch under Run in the case config): when on, every step of a run leaves a viewport screenshot, so the run result page has a picture for passed steps too. It uses disk space and counts toward the run's time limit.
- The run result page now shows step results as they arrive while a run is in progress, with a progress bar. After the run, a step without a screenshot says so, and when the switch is off it links to the case config to turn it on.
- Fixes: the Runs list refreshes right after cases are pulled from the team library; the English step sentence for waiting on a mocked request no longer reads "1 times".
- Runs get two new pages under a new Runs tab: a run history across all cases (status chips, search, trigger and time filters, paging) and a run result page with the step list, a step's screenshots (actual / baseline / diff for visual checks), network requests, DOM snapshot and a live view for runs that stream one. The "last result" and "last run" cells on a case row now open that run directly, and the run history on the case detail page jumps to the same page instead of expanding inline. A "Clean up old runs…" dialog previews how many runs and how much disk space a cleanup would free (runs older than 30 / 90 / 180 days) before anything is deleted; runs still in progress are never touched.
- Follow-up fixes on the Runs pages: run durations no longer count the time spent in loop / branch blocks twice (runs recorded earlier keep their old, larger value); "Clean up old runs…" can also remove leftover run folders when there are no old runs to delete; the case detail page is no longer pulled to the run result page by runs started in the background (scheduled regressions, session replays) — only a replay started from that page jumps there; the Network tab of a passed loop / branch lists the requests of every step inside it; while a run is in progress the step list says that step results appear when the run finishes, instead of showing an empty list; the Runs list refreshes right after a case is renamed, moved, deleted or refreshed from the team library; the "no screenshot" hint links to the case page.
- UI test cases page rebuilt: folder tree, status chips, search / filter / sort, and multi-select with batch actions (run, move, set priority, enable, disable, delete) plus a batch-run progress bar. "New case" no longer asks for step JSON; "Duplicate" in the row menu copies an existing case into a chosen folder. The Cases / Credentials / Team tabs move to the top bar as real links with their own addresses.
- The case list adds a last-10-runs bar and a running indicator per row. Running a case, or changing its folder / priority, no longer bumps it to the top of the list.
- Cases gain folders and priorities (kept on this desktop; team-published cases can be moved and prioritized too) and a local version history (its viewer arrives in a later update).
- Case detail: the edit form gains folder and priority; leaving unsaved changes and deleting a case now use in-app dialogs instead of system prompts.
- Database upgraded to v20: new tables for folders and case versions; existing cases get their first version automatically.

## 0.1.2

- Fix: chat sessions and workflows invisible in the sidebar after upgrading from 0.1.0/0.1.1 (new columns missing in existing databases — now backfilled idempotently on startup; all data intact).
- Release page now ships unsigned-installation instructions (macOS Gatekeeper "damaged" notice / Windows SmartScreen bypass) — the installer is not actually corrupted.

## 0.1.1

- Automation run detail experience: right-side run board for quick switching, topology/steps dual view, node detail inspector dialog, per-run chat drafts.
- Fix: run graph canvas broken on session routes (collapsed height, no pan/zoom, node clicks ineffective).
- Fix: node detail dialog height jump on tab switch.

## 0.1.0

- Initial release.
