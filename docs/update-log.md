# Update Log

## Unreleased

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
