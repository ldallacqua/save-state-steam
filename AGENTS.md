# Working on the Steam plugin

This folder is a project of its own inside Save State's repository ([ADR 012](../docs/adr/012-steam-plugin-here.md)). Run every command here, in `steam-plugin/`, with npm. The repository's own [AGENTS.md](../AGENTS.md) decides branches, commits, pull requests and merging; for the code in this folder, this file does. Its rule that the browser tests are off is about the site's: `npm run verify` runs here for every change.

These instructions apply to contributors using any editor, coding assistant, or model. The source of truth is the checked-in code and documentation. The development loop requires no AI-specific tooling, accounts, or credentials.

## First run

- Use Node.js 24 on Windows or Linux x64.
- Run `npm ci`, then `npx playwright install chromium --only-shell` and `npm run verify`. On Linux, add `--with-deps` to the browser install if host libraries are missing.
- Start with [Architecture](docs/architecture.md) when touching Steam integration. [Contributing](CONTRIBUTING.md) has the manual verification procedure.

## Where to work

| Area | Entry points |
| --- | --- |
| Native Steam hooks | `backend/main.lua`, `frontend/index.tsx` |
| Status membership, synchronization, and cache | `frontend/collections.ts` |
| Browser preferences and legacy migration | `frontend/preferences.ts` |
| Picker, badges, and right-click menu | `frontend/components.tsx`, `frontend/context-menu.tsx`, `frontend/save-state-steam.css` |
| Adult filtering, the panic button, the show shortcut and the settings panel | `frontend/adult-filter.ts`, `frontend/panic-button.tsx`, `frontend/adult-hotkey.ts`, `frontend/settings.tsx`, `shared/adult-content.ts` |
| Hide on other devices, and games archived on Save State (the account's Hidden collection) | `frontend/steam-hidden.ts` |
| Store pages (the adult filter in the Store and the wishlist) | `webkit/index.ts` |
| Integration diagnostics and the bug report | `frontend/diagnostics.ts`, `frontend/patch-check.ts` (whether the patches reached Steam) |
| Game list CSV export | `frontend/export.ts`, `save_games_csv` in `backend/main.lua` |
| Game scores: chip, popover and scores file | `frontend/score-picker.tsx`, `frontend/scores.ts`, `load_scores` and `save_scores` in `backend/main.lua` |
| Sync with Save State: the card, when to sync, merging scores, private and archived games, calls to the site | `frontend/sync-settings.tsx`, `frontend/score-sync.ts`, `frontend/score-merge.ts`, `frontend/private-sync.ts`, `frontend/sync-calls.ts`, `sync_*` in `backend/main.lua` |
| Automatic moves: to PLAYING on launch, and the pause to ON HOLD | `frontend/auto-hold.ts` |
| Reproduction and behavior checks | `test/harness-runtime.js`, `test/fixtures/library.js`, `test/webkit-runtime.js` |

## Integration invariants

- Read collection getters through the readiness check. The store object can exist before the data that its getters dereference.
- Keep Steam responsible for collection writes and cloud synchronization. Use the existing collection methods and keep common collections independent of status changes.
- Preserve the native menu fallback, individual error boundaries, and idempotent method hooks. Recheck the installed client with `npm run check-patches -- "<Steam folder>"` when changing the Lua patches, and update `PATCH_MARKERS` in `frontend/patch-check.ts` with them.
- Report each new integration point to `frontend/diagnostics.ts` so the settings panel can show it. Keep game and collection names out of the copied report.
- Keep the collection index and its invalidation together. A sync can replace members without changing the count. Add a focused regression case to the fixture suite when changing that behavior.
- Keep `millennium.toml` as the source for the package ID. The old storage prefix remains only for migration and its tests. Preserve current preferences when migrating.
- The Save State key stays in the Lua backend. Never return it to the frontend, log it, or send it anywhere but the site that made it.
- Edit the CSS source and regenerate it through the scripts. Keep Steam files, live-library exports, browser profiles, bundles, and screenshots captured from personal accounts out of Git.

## Reporting verification

Use `npm run verify` for every change affecting runtime behavior. Record any Steam build used for an optional live smoke test. The default suite builds and runs the extension with synthetic data and has no effect on the installed client. A live installation is an explicit step.
