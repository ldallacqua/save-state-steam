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

The Lua backend patches nine points in Steam's client bundle. The patch looks up `SaveStateHooks` only when Millennium exposes its plugin registry. A missing row badge, picker, or cover size choice renders an empty extension slot. A missing context menu or notifications hook leaves Steam's menu in place. The frontend checks that the collection store is ready before reading getters that depend on data loaded from Steam storage.

`frontend/diagnostics.ts` turns these fallbacks into a visible state. A patch only runs when Steam renders its part of the UI, so each inserted component reports when Steam calls it and when it takes a fallback path. Error boundaries report caught errors. The method hooks for exclusive statuses, the adult filter, and the keyboard pause expose their install state. The settings panel lists each integration and copies a report with the extension, Millennium, and Steam versions. The report leaves out game and collection names.

`scripts/check-patches.js` checks that each patch matches exactly once in an installed build and that the transformed JavaScript parses. The browser harness tests the plugin bundle against a local simulation. A live Steam smoke test covers client behavior the simulation cannot reproduce.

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

## Preferences and adult filtering

The frontend selects English or Brazilian Portuguese from the Steam client language in SharedJSContext at startup. English is the fallback. The translation catalogs cover interface and diagnostic report text. Collection names still come from Steam.

Preferences live under `save-state-steam:` in the Steam browser profile. `frontend/preferences.ts` copies legacy values only when the corresponding current preference is absent.

The optional adult filter uses Steam content descriptors and refreshes visibility in its Library UI. The filter leaves the stored memberships and Hidden collection intact. Its visibility scope is limited to Library surfaces that use the intercepted Steam check.

## Notifications bell

The desktop bell menu filters wishlist sale notifications before Steam builds the rows. Each card has a featured app ID, including cards for a group of games. The extension checks that app against Steam's Store item cache, using the same content descriptors as the Library and Store. The cache already serves the cards and covers games outside the Library. A sale stays out of the menu while its featured game is unclassified or if Steam identifies it as adult. The filter changes only the groups passed to the bell menu, so toggling it updates an open menu without modifying the notification store.

## Store

`webkit/index.ts` runs in every page Steam opens and acts on Store pages (`store.steampowered.com`). It cannot read the Library preferences, so `frontend/adult-filter.ts` copies **Hide adult games** to Millennium's plugin configuration (`hideAdult`) at startup and on every change. The page reads that key, subscribes to it, and checks it every few seconds while visible. The way back is the [show shortcut](#show-shortcut): pressed on a Store page, it writes `false` to the same key, and the Library applies it.

A mutation observer finds games on the page before they paint, in three forms. The older Store markup (search results, the home page tabs, DLC rows, bundles, the wishlist) puts the app IDs in `data-ds-appid`; bundles list several. The React showcases only link to `/app/<id>`. A few surfaces, such as the tab preview and animated strips, only show the game's art or trailer, whose URL carries the app ID (`/steam/apps/<id>/`, `/store_trailers/<id>/`). Trailer thumbnails also live under `/steam/apps/`, but with the movie ID (`/steam/apps/<movie>/movie…`), so those URLs are ignored.

Search results carry the content descriptors in `data-ds-descids`, which the page uses directly. For the other games it asks `IStoreBrowseService/GetItems` in batches of the app IDs on the page, with the Store country from Steam's `steamCountry` cookie, and asks the US store for games that the first country does not describe. `shared/adult-content.ts` holds the adult rule for both sides. Answers stay in the Store's local storage for 30 days, or one day for games without an answer, so the page also classifies games while the filter is off and the panic button acts at once.

What disappears depends on the form. An element with `data-ds-appid` hides itself. From a link with an image, or from a piece of art, the page climbs to the largest block that shows only that game and adds at most 300 characters of text, so the whole capsule leaves with its title and price, but a description that mentions the game stays. A text-only link hides alone. Inside a virtual list row (`[data-index]`, as in the wishlist), the row keeps its element but not its content, so it measures zero and the list moves the next rows up. With the filter on, a game still waiting for an answer stays invisible at its usual size. If the Store API fails, those games show and the page waits a minute before asking again.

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
