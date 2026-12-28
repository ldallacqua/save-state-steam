# Save State for Steam

**One status per game, right in your Steam Library.**

Save State for Steam is a Millennium extension from the Save State project, formerly Shelf. It turns the Steam collections you already use into a status system. Move a game from **Backlog** to **Playing** or **Completed** from its page, its right-click menu, or by dragging it in the Library.

[Download the latest release](https://github.com/ldallacqua/save-state-steam/releases/latest) · [Install](#install) · [Develop](#develop) · [Contribute](CONTRIBUTING.md)

![Save State status picker with a checked On Hold entry and status badges beside games in the Library](docs/images/status-picker.png)

_Preview generated from the test harness with fictional games._

## What you can do

| In Steam | What Save State adds |
| --- | --- |
| Library sidebar | A colored icon beside each game that has a status. |
| Library sidebar images | Optional. Each game’s banner or portrait cover replaces its small icon in taller rows, so games are easier to recognize. Custom artwork shows too. |
| Library sidebar header | A panic button (a crossed-out eye) beside the collections button. One click hides adult and private games at once and leaves the page of one. It shows only when the Library has such games and they are visible. To show them again, press **Ctrl+Shift+A** in the Library or the Store, or turn the setting off. |
| Collection view | A cover size choice (**S**, **M**, **L**) beside **Sort by**. It uses Steam’s own Library display size, which also appears in Steam’s Library settings. |
| Game details | A status picker next to the Play controls, and a score from 0 to 100 beside it. Type the number, drag the slider, or pick 50 to 100; it saves by itself. Finished games without a score show **Rate it**. The sidebar icon’s tooltip shows the score too. |
| Save State | Optional. Connect your [Save State](https://savestate.gg) account in the extension settings and scores stay the same in both. What you do on one side happens on the other: games hidden here become private there and the other way around, games you hide with Steam’s own **Hide** are archived there, and games archived there go to **Hidden** in Steam until you bring them back. Hiding or showing holds everywhere you are signed in. You allow the PC on the site, see how many games will change before anything does, and can disconnect from either side. If a score changed in both, Save State’s stays. |
| Store | With **Hide private games** on, adult games also leave the Store: the home page, search, recommendations, and your wishlist, which closes the gaps. An adult game's Store page returns to the Store home. The panic button turns this on as well, and **Ctrl+Shift+A** on a Store page shows the games again everywhere. |
| Notifications bell | With **Hide private games** on, a wishlist sale card stays out of the desktop bell menu when the featured game is adult or Steam has yet to provide its content descriptors. Other notifications still appear. |
| Right-click menu | A **Status** submenu for one game or a multi-selection, with counts, checkmarks, and **No status** to clear the selection’s statuses. Regular collections retain their native menu entries. |
| Drag and drop | With exclusive statuses enabled, dropping a game into one status collection removes it from the others. |
| Move to PLAYING on launch | Optional. Opening a game can move it to `PLAYING`, even if it has no status. Games in `PLAYED` or `COMPLETED` keep their status. Software and tools never get a status. |
| Automatic pause | Optional. A game in `PLAYING` that you have not opened for the chosen number of days (14 to 90) moves to `ON HOLD`, including games you moved there by hand from `PLAYED`. With move to `PLAYING` on launch, it comes back when you open it again. |
| Export game list | In the extension settings, **Save CSV** writes `save-state-games-<date>.csv` to your Downloads folder: one row per game with its status, your score, other collections, hours played, and last-played date, plus the release date, install state, and review scores when Steam provides them. Send it to an AI and ask which game to play next. Hidden games stay out, and so do adult and private games while **Hide private games** is on. |
| Extension settings | Choose which collections count as statuses, review conflicts, and optionally hide games marked by Steam for adult sexual content or frequent nudity, along with the games you marked as private in Steam (**Manage → Mark as Private**), which leave the Library only: use that for an 18+ game that Steam does not flag. **Hide on other devices** also adds the hidden games to **Hidden** in your Steam account, so they leave the Library on devices without the extension. Showing the games again removes only the ones it added, and only on the PC that added them unless you connect a Save State account, so turn it off before uninstalling the extension. With **Hide when Steam starts**, they are hidden again every time Steam opens, even if you showed them before it closed. **Diagnostics** shows which Steam integrations are active in the current session and lets you copy a report. |

The extension recognizes these collection names as statuses: `PLAYING`, `ON HOLD`, `UP NEXT`, `BACKLOG`, `MAYBE`, `TO REPLAY`, `PLAYED`, `COMPLETED`, `RETIRED`, `DROPPED`, `IGNORED`, and `TRASH`. Create the collections you want in Steam, or designate existing collections in the extension settings.

The interface follows the Steam client language. It supports English and Brazilian Portuguese, with English as the fallback. Collection names appear as you named them in Steam.

### Suggested setup

If you are not sure how to organize your library, start with these nine statuses. They are only a suggestion: use any names and collections that suit you. The same guide is in the extension settings under **How to use each status**.

| Status | Use it for |
| --- | --- |
| `PLAYING` | Games you are playing now. |
| `ON HOLD` | Games you started and want to return to finish. With both automatic options on, games move here and back by themselves. |
| `UP NEXT` | The few games you picked to play soon. Keep this list short. With move to `PLAYING` on launch, a game leaves it when you start playing. |
| `BACKLOG` | Games you want to play and have not started. |
| `MAYBE` | Games you might play someday, or at least give a quick try. |
| `PLAYED` | Games you have played with no pending goal. This includes endless, multiplayer, and live-service games, as well as unfinished games you are happy to leave where they are. They keep this status when opened. |
| `COMPLETED` | Games you finished. To replay one later, keep it here and add it to an ordinary collection. |
| `DROPPED` | Games you played and decided to give up on. You can return to them at any time. |
| `IGNORED` | Games you don’t plan to play, such as bundle extras. |

Games with no status are the ones you have not sorted yet.

`TO REPLAY`, `RETIRED`, and `TRASH` still work for libraries that use them. `TRASH` is the old name for `IGNORED`: to switch, rename the collection in Steam. It keeps its games and stays a status. For anything that is not a stage, such as co-op or replay plans, use an ordinary collection. It can coexist with any status.

## Install

You need the Steam desktop client and [Millennium](https://docs.steambrew.app/users/getting-started/installation). The live integration has been verified on Windows.

1. Download **`io.github.ldallacqua.save-state-steam.star`** from the [latest release](https://github.com/ldallacqua/save-state-steam/releases/latest).
2. Exit Steam, then copy the package into `<Steam>/millennium/plugins/`.
3. Open Steam and enable **Save State for Steam** under **Steam → Millennium → Plugins**. Restart Steam to apply the Library hooks.

### Upgrade from Shelf Status

Disable **Shelf Status** before enabling Save State for Steam. The new package imports missing local preferences on first load, including the adult filter, remembered collections, custom overrides, and exclusive mode. Your game statuses stay in your Steam collections. Existing Save State for Steam preferences take precedence.

### If a Steam update breaks the Library

Disable the extension in Millennium and restart Steam. If the Library fails to render, open the following address through the OS [using Millennium’s URL protocol](https://docs.steambrew.app/users/guides/millennium-protocol).

```text
steam://millennium/settings/plugins/disable/io.github.ldallacqua.save-state-steam
```

## Develop

The code lives in `steam-plugin/`, in [Save State's repository](https://github.com/ldallacqua/save-state/tree/main/steam-plugin). Run the commands there, in that folder. Use Node.js 24 and npm on Windows or Linux x64. The test suite uses a headless Chromium browser and fictional data. It can run without an installed Steam client or account.

```bash
npm ci
npx playwright install chromium --only-shell
npm run verify
```

On Linux, the browser installer accepts `--with-deps` to set up missing system libraries.

| Command | Result |
| --- | --- |
| `npm run verify` | Type-checks the frontend, builds the real package, and runs the browser suite. |
| `npm run build` | Writes the `.star` archive and its extracted frontend bundle to `dist/`. |
| `npm run shots` | Generates the picker, conflict, and settings previews in `test/out/`. |
| `npm run check-patches -- "<Steam folder>"` | Checks the hooks against one installed Steam build. |
| `npm run install-plugin` | Builds and installs the package in the detected Millennium installation. |

## Data and compatibility

Steam stores and synchronizes game membership. The extension stores its own preferences in the local Steam browser profile, and your game scores in `millennium/config/save-state-steam/scores.json` inside the Steam folder. It sends no telemetry. Only if you connect a Save State account, it sends savestate.gg the PC’s name once, then the scores you give, the Steam app IDs they belong to and, if you allow private games, the app IDs of the games you hide, mark as private or add to **Hidden**, whether you hide or show them, and your Steam ID; the connection’s key is kept in `account.json` beside the scores and opens your scores and which games are private or archived, nothing else. **Export game list** writes a file on this PC and sends it nowhere; you choose where to share it. The adult filter runs locally, and only two things change your Steam account, by adding games to **Hidden**, which Steam syncs: **Hide on other devices**, and games archived on a connected Save State account. Steam's global search and Downloads can still surface games it hides.

Store games are usually not in the Library, so on Store pages the extension asks Steam's own store API for the content descriptors of the games on the page. The request carries only their app IDs and the Store country, and goes only to Steam. Search results already include the descriptors, so they need no request. The answers stay on this PC for 30 days, so hiding is immediate for games you have already seen.

Steam’s Library internals can change between client builds. The extension waits for the collection store to become ready and provides native fallbacks when its hooks are unavailable. See [How hiding games works](docs/hiding.md) ([português](docs/hiding.pt-BR.md)) for what private, archived, and Steam’s Hidden mean together, [Architecture](docs/architecture.md) for the integration boundaries, and [AGENTS.md](AGENTS.md) for the tool-independent contributor guide.

Save State for Steam is an independent extension for Millennium.
