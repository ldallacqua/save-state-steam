# Architecture

Save State for Steam runs in the Steam desktop client through Millennium. Starlight packages a Lua backend and a TypeScript/React frontend in one `.star` archive.

```mermaid
flowchart LR
  steam["Steam Library"] --> patches["Lua hooks"]
  patches --> ui["React badge, picker, and menu"]
  ui --> state["Status catalog and collection methods"]
  state <--> store["Steam's collection store"]
  ui --> prefs["Local extension preferences"]
  store --> sync["Steam storage and cloud sync"]
```

## Startup and fallbacks

The Lua backend patches three points in Steam's Library bundle. The patch looks up `SaveStateHooks` only when Millennium exposes its plugin registry. A missing row badge or picker renders an empty extension slot. A missing context menu hook leaves Steam's menu in place. The frontend checks that the collection store is ready before reading getters that depend on data loaded from Steam storage.

`frontend/diagnostics.ts` turns these fallbacks into a visible state. A patch only runs when Steam renders its part of the UI, so each inserted component reports when Steam calls it and when it takes a fallback path. Error boundaries report caught errors. The method hooks for exclusive statuses, the adult filter, and the keyboard pause expose their install state. The settings panel lists each integration and copies a report with the extension, Millennium, and Steam versions. The report leaves out game and collection names.

`scripts/check-patches.js` checks that each patch matches exactly once in an installed build and that the transformed JavaScript parses. The browser harness tests the plugin bundle against a local simulation. A live Steam smoke test covers client behavior the simulation cannot reproduce.

## Status updates

The plugin indexes membership once per collection revision so visible rows can reuse it. Native add/remove hooks publish changes after Steam completes the local store update. A lightweight poll detects external changes, including replacement of a collection or a member set with the same size. The context menu checks for a new snapshot as it opens.

When a user chooses a status, the extension adds the game to the chosen collection before removing other status memberships. Ordinary collections remain separate. Steam controls persistence and synchronization.

## Automatic pause

`frontend/auto-hold.ts` is off by default. When the user picks a number of days, it moves a game from the `PLAYING` status to `ON HOLD` after that many days without being opened, and moves it back when Steam's last-played date is newer than the moment it entered `ON HOLD`. The countdown starts at the later of the last-played date and the moment the extension saw the game enter its status, so a game the user just placed in `PLAYING` is not paused because of an old date. Games in more than one status are left for the user. Moves go through the same collection methods as the picker, so Steam still persists and synchronizes them. The module checks on every collection change and once a minute, and it reports its state to the diagnostics.

## Preferences and adult filtering

Preferences live under `save-state-steam:` in the Steam browser profile. `frontend/preferences.ts` copies legacy values only when the corresponding current preference is absent.

The optional adult filter uses Steam content descriptors and refreshes visibility in its Library UI. The filter leaves the stored memberships and Hidden collection intact. Its visibility scope is limited to Library surfaces that use the intercepted Steam check.
