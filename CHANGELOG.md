# Changelog

## Unreleased

- Added `UP NEXT` as a recognized status, with its own icon and color, for the few games you picked to play soon. With **Move to PLAYING on launch** on, opening one moves it to `PLAYING`.
- Renamed `TRASH` to `IGNORED` in the suggested setup, with a closed-eye icon in place of the trash can. `TRASH` is still recognized, and renaming the collection in Steam keeps its games and its status.
- Reworded `MAYBE` in the suggested setup to games you might play someday, or at least give a quick try. The guide now also says that games with no status are the ones you have yet to sort.
- Added a score from 0 to 100 for each game. A **Score** chip beside the status picker on the game page opens a small panel: type the number, drag the slider, or pick 50 to 100. It saves by itself, and **Clear score** removes it. Finished games without a score (`COMPLETED`, `PLAYED`, `DROPPED`, `RETIRED`) show **Rate it**. Scores are kept in a file in the Steam folder, appear in the sidebar icon’s tooltip, and are exported as `my_score` in the CSV.
- Added **Export game list** to the extension settings. It saves a CSV file to your Downloads folder with each game’s status, your score, other collections, hours played, and the date you last opened it, plus the release date, install state, and review scores when Steam provides them. Send it to an AI and ask what to play next. Hidden games stay out, and so do adult games while **Hide adult games** is on. If the file can’t be saved, the same list can be copied instead.
- Added a cover size choice (**S**, **M**, **L**) to the header of each collection, beside **Sort by**. It sets Steam’s own Library display size, so the grid resizes at once and the choice also shows in Steam’s Library settings.
- Added an optional setting to show each game’s banner or portrait cover in place of its icon in the Library sidebar, in taller rows. Custom artwork set in Steam shows too.
- Extended **Hide adult games** to the Store: the home page, search, recommendations, bundles, and the wishlist, where the remaining games close the gap. An adult game's Store page returns to the Store home. The panic button turns it on there too. To tell which games are adult, the extension reads the content descriptors in search results and asks Steam's store API for the other games on the page, and keeps the answers on this PC for 30 days.
- Added **Hide when Steam starts**. Every Steam session begins with adult games hidden, even if they were shown when Steam closed or the PC shut down. The extension backend turns the filter on before any Store page opens.
- Added **Ctrl+Shift+A** to show adult games again from the Library or a Store page, without opening the extension settings. It only shows them, so pressing it in a hurry never reveals hidden games by accident; the panic button hides them.
- Added a panic button (a crossed-out eye) at the top of the Library sidebar, beside the collections button. One click turns on **Hide adult games** and leaves an adult game’s page if one is open. The button disappears while adult games are hidden.
- Added an English interface alongside Brazilian Portuguese. The extension follows the Steam client language and falls back to English.
- Added an optional automatic pause. A game in `PLAYING` that has not been opened for the chosen number of days moves to `ON HOLD`.
- Added an optional move to `PLAYING` on launch, including for games without a status. Games in `PLAYED` or `COMPLETED` keep their status. Software, tools and games in more than one status are left alone.
- Added `PLAYED` as a recognized status, with its own icon and color, for games you have played with no pending goal, including endless, multiplayer, and live-service games.
- Added a suggested use for each status to the settings (**Como usar cada status**) and the README. It is a suggestion, and any collection can still be used as a status.
- Fixed the status picker, **Status** menu, cover size, panic button, sidebar images, and bell menu filter after the December 2026 Steam update. The Library now loads as ES modules, with template strings and short class names, so seven of the nine patches stopped matching. The patches now fit both the old and the new code, and `npm run check-patches` skips old files that Steam leaves in its folder but no longer loads. With the new code, the **Steam patches** row reads the code files the Library loaded. It reports missing patches only when those files contain some of the extension's changes; otherwise it shows **Not checked**.
- Fixed the Library badge, status picker, **Status** menu, cover size, panic button, sidebar images, and bell menu filter all disappearing after a Steam restart. The bell menu patch produced invalid code under Millennium’s Rust regex rules, so Millennium dropped every patch. `npm run check-patches` now applies replacements with the same rules.
- Added a **Steam patches** row at the top of **Diagnóstico**. When Steam opens without the extension’s changes, it shows the error and what to do, and the parts that depend on them show **Not applied** instead of waiting forever. The copied report lists which patches are missing.
- Added a **Diagnóstico** section to the extension settings. It shows which Steam integrations are active in the current session, explains how to check the ones that have not appeared yet, and copies a report with the extension, Millennium, and Steam versions for bug reports.
- Redesigned the extension settings for Millennium's narrow settings drawer. Status collections are one compact list with their icons and game counts, conflicts appear inside that list, the adult-game list opens inside its own setting, and diagnostic details open on demand.

## 0.2.0

- Renamed Shelf Status to **Save State for Steam** and migrated local settings to the new package namespace.
- Published the status picker, list badges, multi-select context menu, and optional adult-content filter together.
- Added a Steam-independent test fixture, browser checks, and contributor documentation.
- Restored the contents of fully filtered collections immediately when the adult filter is turned off.
