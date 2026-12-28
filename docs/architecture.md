# Architecture

Save State for Steam runs in the Steam desktop client through Millennium. Starlight packages a Lua backend, a TypeScript/React frontend for the Library (SharedJSContext), and a small webkit module for Store pages in one `.star` archive.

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

The Lua backend patches nine points in Steam's client bundle. Until December 2026 that was the webpack file `sp.js`. Since then Steam loads the Library as ES modules: `library.js` imports `chunk~<hash>.js` files, strings are template literals, and CSS module classes are plain names or string literals. Each `find` accepts both forms, and minified names may contain `$`. The context menu patch passes Steam's `Submenu` component; the extension takes `MenuItem` and the separator from the elements Steam builds for **Add to** (`add-all-to-new` and `add-all-to-new-separator`), so it does not depend on how Steam's modules are organized. The patch looks up `SaveStateHooks` only when Millennium exposes its plugin registry. A missing row badge, picker, or cover size choice renders an empty extension slot. A missing context menu or notifications hook leaves Steam's menu in place. The frontend checks that the collection store is ready before reading getters that depend on data loaded from Steam storage.

`frontend/diagnostics.ts` turns these fallbacks into a visible state. A patch only runs when Steam renders its part of the UI, so each inserted component reports when Steam calls it and when it takes a fallback path. Error boundaries report caught errors. The method hooks for exclusive statuses, the adult filter, and the keyboard pause expose their install state. The settings panel lists each integration and copies a report with the extension, Millennium, and Steam versions. The report leaves out game and collection names.

A part that Steam never calls would otherwise stay at Waiting forever, so `frontend/patch-check.ts` also checks that the patches reached Steam. It reads the source of the module functions in `webpackChunksteamui` and looks for one marker per patch: the `SaveStateHooks?.<name>` text that the patch inserts. The **Steam patches** row is the first in the list. If no marker is found, Millennium served the original file, for example because a patch made it invalid. If only some are missing, Steam changed and those patches no longer match. The parts that depend on a missing patch show Not applied until Steam calls them. The result is kept once every marker is found; otherwise the check runs again when Steam loads more code. If the module list does not exist or does not contain Steam's Library code, the row shows Not checked and no part is marked.

With ES modules there is no module list. The check collects the `sp.js` and `chunk~<hash>.js` URLs the page loaded, from the resource timing entries and the script and module preload elements, and reads their text with `fetch`. It reads each file once, stops when every marker is found, shows Loading while it reads, and tells the panel when it finishes. A fetched copy may not carry Millennium's changes, so the text only proves what it contains: with some markers, the missing ones are reported as before; with none, the row shows Not checked instead of Not applied. `PATCH_MARKERS` must follow the patches in `backend/main.lua`: the test suite checks one marker per patch, in order, and `check-patches` confirms that each marker is visible in the module functions, or in the text of a module file, of an installed build.

`scripts/check-patches.js` checks that each patch matches exactly once in an installed build and that the transformed JavaScript parses. Steam leaves files from older builds in `steamui`. For an ES module build the script follows the file names from `index.html` through the imports and counts only the files Steam loads; for a webpack build, where chunks are named at run time, it counts every file. It applies replacements the way Millennium does, with Rust regex rules: `\1` becomes `$1`, and Rust reads the longest group name, so `\1abc` refers to a group named `1abc` and inserts nothing. A group reference in a replacement must be followed by something other than a letter, digit, or `_`. If the patched file no longer parses, Millennium serves the original file, which drops every patch in it. The browser harness tests the plugin bundle against a local simulation. A live Steam smoke test covers client behavior the simulation cannot reproduce.

## Library view

`frontend/library-view.tsx` holds two changes to how the Library looks. Both use Steam's own rendering.

**Cover size** sits in the collection header, inside the right-aligned area Steam keeps beside **Sort by**. It reads and writes Steam's `library_display_size` client setting (0 automatic, 1 small, 2 medium, 3 large) through `window.settingsStore`, so the collection grid measures its covers again and the value also appears in Steam's Library settings. Steam does not notify code outside its stores, so the choice rereads the setting once a second while it is visible. On automatic, no size is selected.

**Sidebar images** (banners or covers) need four patches together. The game list is virtualized and measures each row position once, so one patch asks the extension for the height of game rows (collection rows keep theirs): 40px for banners, 46px for covers. It also keeps a reference to the list to recompute heights when the option changes. Steam gives every row 26px and never recomputes the stored heights, so a second patch reports each change of the visible rows: opening or closing a collection, filtering, or reordering. The extension compares the row types (collection or game) with the previous ones and recomputes from the first row that changed type. Otherwise a game row keeps the 26px of the collection row that was there before and the rows below overlap. Another patch passes `ssArt` (`"banner"` or `"cover"`) to the row icon, and the third uses it to request the store header (asset type 3) or the portrait Library capsule (type 0) from Steam's image component in place of the icon (type 4). A row asks for an image only after both list patches have run, so a missing one leaves Steam's row heights and icons in place. The download ring is skipped in those rows; the row text still shows progress.

## Status updates

The plugin indexes membership once per collection revision so visible rows can reuse it. Native add/remove hooks publish changes after Steam completes the local store update. A lightweight poll detects external changes, including replacement of a collection or a member set with the same size. The context menu checks for a new snapshot as it opens.

When a user chooses a status, the extension adds the game to the chosen collection before removing other status memberships. Ordinary collections remain separate. Steam controls persistence and synchronization.

## Automatic moves

`frontend/auto-hold.ts` holds two automations. Both are off by default and both read Steam's last-played date (`rt_last_time_played`).

**Move to PLAYING on launch** stores the newest last-played date it has seen, measured on Steam's own clock. Turning it on records that value without moving anything. On each later check, a game with a newer date was opened since the last check, including on another PC while this Steam was closed. Such a game moves to `PLAYING` unless it is in `PLAYED`, `COMPLETED`, or more than one status. Only apps of the game type move. A non-Steam shortcut moves only when the user has already placed it in a status. Dates more than a day ahead of the local clock are ignored.

**Automatic pause** applies when the user picks a number of days. It moves a game from `PLAYING` to `ON HOLD` after that many days without being opened. The countdown starts at the later of the last-played date and the moment the extension saw the game enter its status, so a game the user just placed in `PLAYING` is not paused because of an old date. A manual move from `PLAYED` starts the same countdown. Games in more than one status are left for the user.

Moves go through the same collection methods as the picker, so Steam still persists and synchronizes them. The module checks on every collection change and once a minute, handling launches first so that a returning game joins the pause countdown at once. Each automation reports its own state to the diagnostics.

## Export game list

`frontend/export.ts` builds a CSV for an AI to read: one row per game in the Library, in the order of the Status menu, then by name. Hidden games, games blocked by Family View and, while **Hide private games** is on, adult and private games stay out. Programs, demos, and non-Steam shortcuts are included only when they have a status or a score. A game in more than one status lists them all, joined with `+`.

| Column | Source |
| --- | --- |
| `name`, `appid` | The app overview. |
| `status` | The status collections, as named in Steam. Empty for games without a status. |
| `my_score` | Your score from 0 to 100 (see [Game scores](#game-scores)). `0` is a score; an unrated game is empty. |
| `hours_played`, `hours_last_2_weeks` | `minutes_playtime_forever` and `minutes_playtime_last_two_weeks`, in hours with one decimal. |
| `last_played` | `rt_last_time_played`, as a local date. Empty if the game was never opened. |
| `collections` | Favorites and the static collections that are not statuses, separated by `; `. |
| `release_date` | `rt_original_release_date`, or `rt_steam_release_date`, as a UTC date. |
| `installed` | `yes` or `no`, from the local client data. |
| `metacritic`, `steam_reviews_percent` | `metacritic_score` and `review_percentage_without_bombs`. Zero counts as no score. |

Each field is read defensively, because Steam can rename them between builds. A field Steam does not provide stays empty, and an optional column that is empty for every game leaves the file. The file is UTF-8 with a byte order mark, so spreadsheets show accents correctly, and uses CRLF line endings. Text that starts with `=`, `+`, `-`, or `@` gets a leading apostrophe so a spreadsheet does not run it as a formula.

The Library cannot download files, so the frontend passes the text to `save_games_csv` in `backend/main.lua`, a `---@ffi` function that Starlight exposes to the frontend as `backend.save_games_csv`. The backend chooses the folder (Downloads, then Documents, then the user folder) and the name, `save-state-games-<date>.csv`, so a caller only chooses the contents of that file. It returns the path, or an empty string on failure. The settings panel shows the file name and opens the folder through `SteamClient.System.OpenLocalDirectoryInSystemExplorer`. If the backend fails, the panel offers to copy the same text. The diagnostics record the last result with a code; the report never includes the path, which contains the PC user name.

Before building the file, the export waits for the scores to load. If the scores file can't be read, the file goes out without `my_score` and the panel says so.

## Game scores

The score chip sits beside the status chip in the Play bar (`frontend/score-picker.tsx`), so it needs no extra Steam patch. Its popover is portaled to the window body, like the status menu, and pauses Steam's keyboard simulator while open; it also handles Esc, Enter and the slider arrows in the window capture phase, in case the pause fails.

`frontend/scores.ts` keeps the scores in memory and the backend keeps them in a file, outside the Steam browser profile that a cache reset can wipe:

`<Steam>/millennium/config/save-state-steam/scores.json`

```json
{ "format": "save-state-steam/scores", "version": 1, "scores": { "440": { "score": 82, "at": 1765600000 } } }
```

`at` is when the score last changed, in seconds. Removing a score removes its entry.

- **Loading.** The frontend calls `backend.load_scores` once at startup and retries once after two seconds if the backend fails. Millennium turns a returned string that is JSON into an object, so the parser accepts both forms. An empty string means the file does not exist yet.
- **Saving.** Each change sends the whole file to `backend.save_scores`, which writes a `.tmp` file next to it and renames it over the old one. Writes run one at a time; changes made during a write go into the next write.
- **When the file can't be read.** If the file is not valid JSON, the backend fails, or the file has a newer `version`, editing stays locked so the extension never overwrites scores it could not read. Opening the popover, or **Try again**, reads the file again. The diagnostics show the reason as a code and the number of scores, never the scores themselves.

The sidebar badge tooltip adds the score to the status name.

## Sync with Save State

**Sync with Save State** keeps scores and private games the same here and on savestate.gg. It is off until someone connects. [ADR 013](../../docs/adr/013-steam-plugin-account.md) has the reasons and the site's side.

| Part | Does |
| --- | --- |
| `sync_*` in `backend/main.lua` | Every call to the site, and the connection's key |
| `frontend/score-merge.ts` | Decides what changes on each side. No Steam, network or clock in it. |
| `frontend/score-sync.ts` | Connecting, when to sync, retries, and the state the card and the diagnostics show |
| `frontend/private-sync.ts` | Private and archived games, hiding and showing, and what the plugin put in Hidden, both ways |
| `frontend/sync-calls.ts` | One call at a time, and what each kind of failure means |
| `frontend/sync-settings.tsx` | The card in the settings |

- **Connecting.** The backend asks the site for a code and keeps the secret that goes with it. The card shows the code and opens `savestate.gg/connect` in the person's browser. Once it is allowed there, the backend is handed a key once and stores it in `account.json`, beside `scores.json`. The key opens scores and, if the person allowed it, which games are private or archived. It goes only to the address that made it, and never reaches the frontend or the log.
- **The first sync waits for a yes.** The card shows how many scores would change on each side. Before anything does, the backend copies the scores to `scores-before-sync-<date>-<time>.json`.
- **Merging.** Three scores per game: here, on Save State now, and on Save State at the last sync (the base). When one side changed, the other follows. When both did, Save State's stays. A score missing here counts as cleared only if someone cleared it here (`cleared`), so a lost file never clears Save State. Games that aren't in Save State keep their score on this PC.
- **`sync.json`** has the base, the cleared scores, the Steam user who connected, and the library's version. The base never gets ahead of `scores.json`: if the scores can't be saved, the sync stops there.
- **When.** Three seconds after a score changes, five seconds after Steam starts, and at most every five minutes while the Library or the settings are used. Without an answer it tries again after 1, 5, then every 15 minutes. If the library's version hasn't changed, the site answers with nothing but that version.
- **Private games, both ways.** While games are hidden here, the ones the filter hides are sent to the site, which makes them private. The site hears each app of that list once. A game made public there comes back in `shown` and leaves the filter here, adult or not. Marking or unmarking a game as private in Steam is sent as a change (`onPrivateMarks`), never as a list, and the list Steam loads in the first minute is not a change. An app Save State has no game for, such as a demo, is kept there and told to the account's other PCs. A key without the permission, or with the one from before 0.4, syncs scores alone, and the card offers to allow it.
- **Hiding and showing hold for the account.** The setting, the panic button, and the show shortcut all go through `chooseHide`. The choice is kept in `sync.json` until the site answers. A "show" names the last hiding this PC knew of, so a late one never undoes a newer "hide": the games hide again here and the card says to turn the setting off once more. While a Steam window is in view, the plugin asks the site at most once a minute, and follows what changed there. **Hide when Steam starts** stays on this PC (`hidden-by-start`): it is not sent, and puts nothing in Hidden.
- **Hidden by hand is archived.** The plugin compares Steam's Hidden collection with what it held at the last look, and archives on the site the games that nobody's plugin put there. A game the filter hides counts only when it was hidden from this PC's **Hide** menu (`SetAppsAsHidden`). A game that is not in Save State waits. Games already in Hidden before connecting are counted in the first summary.
- **Archived games** go to Steam's Hidden collection and stay there. See [Hide on other devices](#hide-on-other-devices).
- **Paused** while another Steam user is signed in or the scores file can't be read. When the site no longer accepts the key, the backend deletes it and the card offers to connect again. Scores always stay.
- The plugin's Lua handles one call at a time, so calls to the site go one by one and give up after 8 seconds. Steam itself doesn't wait for them.

To try it against the site on this PC, start Steam with `SAVE_STATE_URL=http://localhost:<port>`. No other address is accepted.

## Preferences and adult filtering

The frontend selects English or Brazilian Portuguese from the Steam client language in SharedJSContext at startup. English is the fallback. The translation catalogs cover interface and diagnostic report text. Collection names still come from Steam.

Preferences live under `save-state-steam:` in the Steam browser profile. `frontend/preferences.ts` copies legacy values only when the corresponding current preference is absent.

The optional adult filter uses Steam content descriptors and refreshes visibility in its Library UI. The filter leaves the stored memberships and Hidden collection intact, unless [Hide on other devices](#hide-on-other-devices) is on. Its visibility scope is limited to Library surfaces that use the intercepted Steam check.

The same switch covers the games the user marked as private in Steam (**Manage → Mark as Private**), including 18+ games that Steam does not flag with an adult content descriptor. Until 0.4 they had a setting of their own; someone who had it off sees a note once. Steam keeps that list in `appStore.m_setPrivateApps`, an observable set that `UpdatePrivateApps` replaces when the account's list changes on any PC, and answers `appStore.BIsAppPrivate(appid)`. The filter reads that answer in the same `BIsAppBlocked` hook. It also hooks `UpdatePrivateApps` and refreshes the lists after Steam replaces the set, because the header totals are cached outside MobX and would otherwise show the old total. Unmarking a game invalidates every collection, as showing the games does: a collection whose games are all blocked never reads the Hidden collection, so swapping Hidden alone would leave it empty. Private games are hidden in the Library only: the Store, the wishlist, and the bell menu cannot read the account's private list, and a private game is one the user already owns.

## Hide on other devices

For what a person sees, and why, read [How hiding games works](hiding.md).

**Hide on other devices** (preference `hide-in-steam`, off by default) also puts the filtered games in the account's Hidden collection, so they leave the Library on devices without the extension. `frontend/steam-hidden.ts` calls `AddApps` and `RemoveApps` on that collection, as Steam's own **Hide** menu does. Steam saves the collection and syncs it.

The extension only undoes what it did. It writes the IDs of the games it adds to `steam-hidden-apps` on this PC, per Steam account, before adding them. If that write fails, nothing is added. A game the user had already hidden never enters the list, so showing the games leaves it hidden. A listed game that has left Hidden, for example from another device, is not added again until the next hide. Games archived on Save State are kept apart, in `steam-archived-apps`. They go to Hidden once the sync is confirmed, whether or not this option or the filter is on, because Steam has no archive. Showing the games never removes them, and one taken out of Hidden is added again at the next change. Bringing a game back on Save State removes it from Hidden, also when it got archived by being hidden by hand, and hands it to the filter's list if the filter still hides it. Disconnecting changes nothing in Hidden.

With a Save State account, both lists are kept there too (`POST /steam/hidden`), per Steam account, and any connected PC takes out what another added. Without one, the filter's list does not sync: games added on one PC can only be removed by showing them on that PC, or by hand in Steam. Uninstalling the extension leaves them in Hidden, so the option must be turned off first. If Steam does not remove the games, the list stays, the settings card and diagnostics say so, and the next change or Steam start tries again.

Steam stores a collection as one cloud entry, joins the changes made within two seconds into one upload, and backs off when the server refuses. The extension adds these limits on top:

- Each change is one call with all the games, and nothing is written when Hidden already matches.
- Additions are at least 30 seconds apart. Changes in between leave one timer, which applies the final state. Removals are immediate, because a game still in Hidden would stay out of the lists on this PC. A removal only follows an addition, so the gap bounds both.
- An addition waits for the session's first cloud sync, so a game already hidden on another device is not recorded as the extension's own. It also waits while Steam is recovering from a failed request. Both come from `cloudStorageInternalState`; the check every 30 seconds is local.
- At startup the first addition waits 15 seconds, while the game list, private games, and cloud data load.

The local filter never depends on any of this and hides at once. Games stay reachable in the Hidden collection on other devices, and the Store there does not change. Steam does not sync collections for non-Steam shortcuts, so those stay visible on other devices. The diagnostics report carries only the number of games.

## Notifications bell

The desktop bell menu filters wishlist sale notifications before Steam builds the rows. Each card has a featured app ID, including cards for a group of games. The extension checks that app against Steam's Store item cache, using the same content descriptors as the Library and Store. The cache already serves the cards and covers games outside the Library. A sale stays out of the menu while its featured game is unclassified or if Steam identifies it as adult. The filter changes only the groups passed to the bell menu, so toggling it updates an open menu without modifying the notification store.

## Store

`webkit/index.ts` runs in every page Steam opens and acts on Store pages (`store.steampowered.com`). It cannot read the Library preferences, so `frontend/adult-filter.ts` copies **Hide private games** to Millennium's plugin configuration (`hideAdult`) at startup and on every change. The page reads that key, subscribes to it, and checks it every few seconds while visible. The way back is the [show shortcut](#show-shortcut): pressed on a Store page, it writes `false` to the same key, and the Library applies it.

A mutation observer finds games on the page before they paint, in three forms. The older Store markup (search results, the home page tabs, DLC rows, bundles, the wishlist) puts the app IDs in `data-ds-appid`; bundles list several. The React showcases only link to `/app/<id>`. A few surfaces, such as the tab preview and animated strips, only show the game's art or trailer, whose URL carries the app ID (`/steam/apps/<id>/`, `/store_trailers/<id>/`). Trailer thumbnails also live under `/steam/apps/`, but with the movie ID (`/steam/apps/<movie>/movie…`), so those URLs are ignored.

Search results carry the content descriptors in `data-ds-descids`, which the page uses directly. For the other games it asks `IStoreBrowseService/GetItems` in batches of the app IDs on the page, with the Store country from Steam's `steamCountry` cookie, and asks the US store for games that the first country does not describe. `shared/adult-content.ts` holds the adult rule for both sides. Answers stay in the Store's local storage for 30 days, or one day for games without an answer, so the page also classifies games while the filter is off and the panic button acts at once.

What disappears depends on the form. An element with `data-ds-appid` hides itself, except in the recommendations at the end of the home page (`.home_content_single_ctn`), where it covers only the art and the whole card hides. From a link with an image, or from a piece of art, the page climbs to the largest block that shows only that game and adds at most 300 characters of text, so the whole capsule leaves with its title and price, but a description that mentions the game stays. A text-only link hides alone, or with its whole sentence when it is the reason for a recommendation (`.home_content_reason`). Inside a virtual list row (`[data-index]`, as in the wishlist), the row keeps its element but not its content, so it measures zero and the list moves the next rows up. With the filter on, a game still waiting for an answer stays invisible at its usual size. If the Store API fails, those games show and the page waits a minute before asking again.

On a game's own page (`/app/<id>` or its age check), links and art of that game are the page itself and stay. If the game is adult, the page goes blank and replaces itself with the Store home, so going back does not return to it. While the answer is pending, the page stays blank.

The page writes a summary to the plugin configuration (`storeStatus`: how many games the page showed and whether the API answered) for the diagnostics. It contains no game names or IDs. The page writes it when the answer changes, or every six hours at most, so browsing the Store does not rewrite the configuration on each page.

## Panic button

The panic button is a seventh patch in the sidebar header, after Steam's collections button. It turns the same filter on and reads the main window route from `MainWindowBrowserManager`. If the open page is an adult game's, it navigates to the Library home with Millennium's `Navigation`, or with Steam's own history when that is missing. The button renders nothing while the filter is on, when the Library has no adult games, or when the filter could not be installed, so turning the filter off stays in the settings panel and the show shortcut. Because it changes the same setting, it also hides adult games in an open Store page and leaves an adult game's Store page.

## Hide when Steam starts

**Hide when Steam starts** makes every Steam session begin with adult games hidden, even if the last one ended with them shown (for example, after the PC shut down). The Library preference `hide-on-start` is copied to the plugin configuration (`hideOnStart`) at startup and on every change, because the other two parts cannot read the Library preferences.

Three layers act at startup. Millennium does not document an order between the backend, the Library, and Store pages, so each layer works on its own and no surface shows adult games while another is still loading:

- The backend (`backend/main.lua`) does it first thing in `on_load`. Its Lua process starts with Steam, so this normally happens before any page loads. If `hideOnStart` is on, it sets `hideAdult` to `true` and writes the time to `hiddenOnStartAt` for the diagnostics. Errors are logged and leave the other layers in charge.
- The Library calls `applyHideOnStart` first thing in `definePlugin`, without waiting for collections: it saves `hide-adult` as `true` and writes `hideAdult` too, which covers a Millennium without the Lua configuration API.
- A Store page keeps a copy of `hideOnStart` in its own storage, read once per page. Its copy of `hideAdult` is from the previous session, so with the option on the page starts hidden until the configuration answers. While it hides only for this reason, an adult game's page goes blank but is left only once the configuration confirms, so a page the user opened with games shown is not taken away.

Turning the option on does not hide anything at once; it applies the next time Steam opens. The diagnostics row is Active when the backend's mark is from this session (at most ten minutes before the Library loaded), Waiting when the option was turned on during this session, and Partial otherwise: the Library still hides at startup, but a Store page could open first.

## Show shortcut

**Ctrl+Shift+A** shows adult games again, as turning the setting off does. It only shows: the panic button hides, and a key that toggled would reveal the games if pressed in a hurry while they were already hidden. `shared/adult-content.ts` holds the key rule for both sides. The letter follows the key label (`key`), so it works on any Latin layout, and the key position (`code`) on layouts without Latin letters. Ctrl+Alt combinations are left out because they are AltGr on ABNT keyboards.

In the Library, `frontend/adult-hotkey.ts` adds a capture `keydown` listener to each Steam window where the extension draws (the main window, the settings window, menus) when `ensureStyles` first prepares that window's document, and reports to the diagnostics once it is attached. Steam's controller simulator listens in the same phase but only for Esc, Enter, the arrows, Backspace, and F1 to F9. The key does nothing while adult games are visible.

A Store page is a separate document, so `webkit/index.ts` listens there too. It shows the games at once and writes `hideAdult: false` to the plugin configuration. `watchSharedHide` in `frontend/adult-filter.ts` subscribes to that key and applies a value that differs from its own, which saves the preference and writes the same value back, so there is no loop. The change notice may not cross from a Store page to the Library, so while adult games are hidden the Library also rereads the key every three seconds. It starts only after the Library has written its own preference at startup, which stays the value that counts when Steam starts. Both sides ignore configuration reads that started before their own last write finished, so an old value cannot undo the panic button or a change in the settings. If the Store page's write fails, its next read brings back the Library's value.
