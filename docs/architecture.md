# Architecture

Save State for Steam runs in the Steam desktop client through Millennium. Starlight packages a Lua backend, a TypeScript/React frontend for the Library (SharedJSContext), and a small webkit module for Store pages in one `.star` archive.

```mermaid
flowchart LR
  marks["Steam: private marks and content descriptors"] --> filter["adult-filter.ts"]
  filter --> library["Library on this PC"]
  filter <--> hidden["steam-hidden.ts"]
  ignored["Ignored collection"] --> hidden
  hidden <--> account["Hidden collection, synced by Steam"]
  filter <--> config["Millennium plugin configuration"]
  config <--> store["Store pages (webkit)"]
```

The extension has no server and calls no service but Steam. What a person sees, and why, is in [How hiding games works](hiding.md).

## Startup and fallbacks

The Lua backend patches two points in Steam's client bundle. Until December 2026 that was the webpack file `sp.js`. Since then Steam loads the Library as ES modules: `library.js` imports `chunk~<hash>.js` files, strings are template literals, and CSS module classes are plain names or string literals. Each `find` accepts both forms, and minified names may contain `$`. Each patch looks up `SaveStateHooks` only when Millennium exposes its plugin registry. A missing panic button renders nothing. A missing notifications hook leaves Steam's menu in place. The frontend checks that the collection store is ready before reading getters that depend on data loaded from Steam storage.

`frontend/diagnostics.ts` turns these fallbacks into a visible state. A patch only runs when Steam renders its part of the UI, so each inserted component reports when Steam calls it and when it takes a fallback path. Error boundaries report caught errors. The hook behind the Library filter exposes its install state. The settings panel lists each integration and copies a report with the extension, Millennium, and Steam versions. The report leaves out game and collection names.

A part that Steam never calls would otherwise stay at Waiting forever, so `frontend/patch-check.ts` also checks that the patches reached Steam. It reads the source of the module functions in `webpackChunksteamui` and looks for one marker per patch: the `SaveStateHooks?.<name>` text that the patch inserts. The **Steam patches** row is the first in the list. If no marker is found, Millennium served the original file, for example because a patch made it invalid. If only some are missing, Steam changed and those patches no longer match. The parts that depend on a missing patch show Not applied until Steam calls them. The result is kept once every marker is found; otherwise the check runs again when Steam loads more code. If the module list does not exist or does not contain Steam's Library code, the row shows Not checked and no part is marked.

With ES modules there is no module list. The check collects the `sp.js` and `chunk~<hash>.js` URLs the page loaded, from the resource timing entries and the script and module preload elements, and reads their text with `fetch`. It reads each file once, stops when every marker is found, shows Loading while it reads, and tells the panel when it finishes. A fetched copy may not carry Millennium's changes, so the text only proves what it contains: with some markers, the missing ones are reported as before; with none, the row shows Not checked instead of Not applied. `PATCH_MARKERS` must follow the patches in `backend/main.lua`: the test suite checks one marker per patch, in order, and `check-patches` confirms that each marker is visible in the module functions, or in the text of a module file, of an installed build.

`scripts/check-patches.js` checks that each patch matches exactly once in an installed build and that the transformed JavaScript parses. Steam leaves files from older builds in `steamui`. For an ES module build the script follows the file names from `index.html` through the imports and counts only the files Steam loads; for a webpack build, where chunks are named at run time, it counts every file. It applies replacements the way Millennium does, with Rust regex rules: `\1` becomes `$1`, and Rust reads the longest group name, so `\1abc` refers to a group named `1abc` and inserts nothing. A group reference in a replacement must be followed by something other than a letter, digit, or `_`. If the patched file no longer parses, Millennium serves the original file, which drops every patch in it. The browser harness tests the plugin bundle against a local simulation. A live Steam smoke test covers client behavior the simulation cannot reproduce.

## Preferences and the Library filter

The frontend selects English or Brazilian Portuguese from the Steam client language in SharedJSContext at startup. English is the fallback. The translation catalogs cover interface and diagnostic report text.

Preferences live under `save-state-steam:` in the Steam browser profile. `frontend/preferences.ts` copies legacy values only when the corresponding current preference is absent.

**Hide private games** (preference `hide-adult`) covers a game when Steam's content descriptors mark it as adult, or when the user marked it private. On this PC the filter answers through Steam's own `BIsAppBlocked` check, so the games leave the Library surfaces that use it at once, without waiting for the account.

**Manage → Mark as Private** is the way to cover an 18+ game that Steam does not flag. Steam keeps that list in `appStore.m_setPrivateApps`, an observable set that `UpdatePrivateApps` replaces when the account's list changes on any PC, and answers `appStore.BIsAppPrivate(appid)`. The filter reads that answer in the same `BIsAppBlocked` hook. It also hooks `UpdatePrivateApps` and refreshes the lists after Steam replaces the set, because the header totals are cached outside MobX and would otherwise show the old total. Unmarking a game invalidates every collection, as showing the games does: a collection whose games are all blocked never reads the Hidden collection, so swapping Hidden alone would leave it empty. Private games are hidden in the Library only: the Store, the wishlist, and the bell menu cannot read the account's private list, and a private game is one the user already owns.

## Hidden collection

`frontend/steam-hidden.ts` keeps the account's Hidden collection in step with the filter. It calls `AddApps` and `RemoveApps` on that collection, as Steam's own **Hide** menu does. Steam saves the collection and syncs it.

- **Hide** adds every covered game.
- **Show** removes every covered game, except those in the collection named Ignored (`readIgnored` in `frontend/collections.ts`, matched without regard to case). If that collection can't be read yet, nothing is removed and the extension tries again.

**No record of who put a game there.** Steam does not say why a game is in Hidden, and a list kept on one PC is missing on the other. So Show removes covered games whoever hid them, and Ignored is how the user keeps one.

**Following another PC.** A check every 1.5 seconds reads local data only. If games are shown here and more than half of the covered ones (Ignored aside) are in Hidden, another PC hid them. If they are hidden here and more than half of the ones this PC last saw in Hidden have left, another PC showed them. The setting then follows without writing to the collection. The state must hold for two checks, because Steam replaces the whole set when it syncs. Half, not one, so that hiding or unhiding a single game by hand does not flip the rest. A single game removed elsewhere while the games are hidden is added again.

**What stays on this PC**, per Steam account:

| Preference | Use |
| --- | --- |
| `hidden-seen` | Covered games last seen in Hidden. Used for the comparison above, and to release a game that is no longer private. |
| `steam-hidden-apps` | Written by version 0.4, which also hid games that were private only on Save State. The first Show takes them out, except Ignored ones, and deletes the note. |

Losing either never strands an adult or private game: Show works from what Steam marks.

**A game that is no longer private** leaves Hidden while games are hidden. If the whole private list goes empty at once, the extension assumes Steam has not loaded it and removes nothing.

Steam stores a collection as one cloud entry, joins the changes made within two seconds into one upload, and backs off when the server refuses. The extension adds these limits on top:

- Each change is one call with all the games, and nothing is written when Hidden already matches.
- Additions are at least 30 seconds apart, and only the final state counts. Removals are immediate, because a game still in Hidden would stay out of the lists on this PC. A removal only follows an addition, so the gap bounds both.
- An addition waits for the session's first cloud sync, and while Steam is recovering from a failed request. Both come from `cloudStorageInternalState`.
- At startup the first check waits 15 seconds, while the game list, private marks, and cloud data load.
- After a failure it waits five minutes. The settings card and the diagnostics say so.

The local filter never depends on any of this and hides at once. Steam does not sync collections for non-Steam shortcuts, so those stay visible on other devices.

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

The panic button is the first patch, in the sidebar header, after Steam's collections button. It turns the same filter on and reads the main window route from `MainWindowBrowserManager`. If the open page is a covered game's, it navigates to the Library home with Millennium's `Navigation`, or with Steam's own history when that is missing. The button renders nothing while the filter is on, or when the Library has no covered games, so turning the filter off stays in the settings panel and the show shortcut. Because it changes the same setting, it also hides adult games in an open Store page and leaves an adult game's Store page.

## Hide when Steam starts

**Hide when Steam starts** makes every Steam session begin with adult games hidden, even if the last one ended with them shown (for example, after the PC shut down). The Library preference `hide-on-start` is copied to the plugin configuration (`hideOnStart`) at startup and on every change, because the other two parts cannot read the Library preferences.

Three layers act at startup. Millennium does not document an order between the backend, the Library, and Store pages, so each layer works on its own and no surface shows adult games while another is still loading:

- The backend (`backend/main.lua`) does it first thing in `on_load`. Its Lua process starts with Steam, so this normally happens before any page loads. If `hideOnStart` is on, it sets `hideAdult` to `true` and writes the time to `hiddenOnStartAt` for the diagnostics. Errors are logged and leave the other layers in charge.
- The Library calls `applyHideOnStart` first thing in `definePlugin`, without waiting for collections: it saves `hide-adult` as `true` and writes `hideAdult` too, which covers a Millennium without the Lua configuration API.
- A Store page keeps a copy of `hideOnStart` in its own storage, read once per page. Its copy of `hideAdult` is from the previous session, so with the option on the page starts hidden until the configuration answers. While it hides only for this reason, an adult game's page goes blank but is left only once the configuration confirms, so a page the user opened with games shown is not taken away.

The hide counts for the account: `forgetSeen` drops the comparison with the last session, so games another PC had shown go back to Hidden. Turning the option on does not hide anything at once; it applies the next time Steam opens. The diagnostics row is Active when the backend's mark is from this session (at most ten minutes before the Library loaded), Waiting when the option was turned on during this session, and Partial otherwise: the Library still hides at startup, but a Store page could open first.

## Show shortcut

**Ctrl+Shift+A** shows adult games again, as turning the setting off does. It only shows: the panic button hides, and a key that toggled would reveal the games if pressed in a hurry while they were already hidden. `shared/adult-content.ts` holds the key rule for both sides. The letter follows the key label (`key`), so it works on any Latin layout, and the key position (`code`) on layouts without Latin letters. Ctrl+Alt combinations are left out because they are AltGr on ABNT keyboards.

In the Library, `frontend/adult-hotkey.ts` adds a capture `keydown` listener to each Steam window where the extension draws (the main window, the settings window, menus) when `ensureStyles` first prepares that window's document, and reports to the diagnostics once it is attached. Steam's controller simulator listens in the same phase but only for Esc, Enter, the arrows, Backspace, and F1 to F9. The key does nothing while adult games are visible.

A Store page is a separate document, so `webkit/index.ts` listens there too. It shows the games at once and writes `hideAdult: false` to the plugin configuration. `watchSharedHide` in `frontend/adult-filter.ts` subscribes to that key and applies a value that differs from its own, which saves the preference and writes the same value back, so there is no loop. The change notice may not cross from a Store page to the Library, so while adult games are hidden the Library also rereads the key every three seconds. It starts only after the Library has written its own preference at startup, which stays the value that counts when Steam starts. Both sides ignore configuration reads that started before their own last write finished, so an old value cannot undo the panic button or a change in the settings. If the Store page's write fails, its next read brings back the Library's value.
