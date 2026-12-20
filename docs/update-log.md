# Update Log

## Unreleased

- Runs get two new pages under a new Runs tab: a run history across all cases (status chips, search, trigger and time filters, paging) and a run result page with the step list, per-step screenshots (actual / baseline / diff for visual checks), network requests, DOM snapshot and a live view for runs that stream one. The "last result" on a case row now opens that run directly, and the run history on the case detail page jumps to the same page instead of expanding inline. A "Clean up old runs…" dialog previews how many runs and how much disk space a cleanup would free (runs older than 30 / 90 / 180 days) before anything is deleted; runs still in progress are never touched.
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
