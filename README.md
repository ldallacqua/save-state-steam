# Save State for Steam

> **This project is now [Low Profile](https://github.com/ldallacqua/low-profile).** This repository is archived and gets no more updates. To move over, remove this extension and install [Low Profile](https://github.com/ldallacqua/low-profile#install) on each PC. Your hiding settings are kept.

**Hide adult and private games from your Steam Library, on every device.**

Save State for Steam is a Millennium extension from the Save State project. One click sends your adult games, and the ones you marked private, to your Steam account's **Hidden** collection. One shortcut brings them back.

[Download the latest release](https://github.com/ldallacqua/save-state-steam/releases/latest) · [Install](#install) · [How hiding works](docs/hiding.md) · [Develop](#develop) · [Contribute](CONTRIBUTING.md)

![The extension settings: Hide private games turned on, its list of three games, the Ignored collection, and the diagnostics](docs/images/settings.png)

_Preview generated from the test harness with fictional games._

## What it does

| In Steam | What the extension adds |
| --- | --- |
| Top of the Library | A panic button (a crossed-out eye) beside the collections button. One click hides the games and leaves the page of one. It shows only while there are such games to hide. |
| **Ctrl+Shift+A** | Shows the games again, in the Library or on a Store page. It never hides, so pressing it in a hurry is safe. |
| Every device | The games go to **Hidden** in your Steam account, so they also leave the Library on devices without the extension. |
| Two PCs with the extension | Hide or show on one and the other follows. |
| Store and wishlist | Adult games leave the home page, search, recommendations and your wishlist. An adult game's page returns to the Store home. |
| Notifications bell | Sale notices for adult games stay out of the desktop bell menu, and so do notices for games Steam has yet to describe. |
| Extension settings | **Hide when Steam starts** begins every session with the games hidden. **Diagnostics** shows which parts are working and copies a report. |

**Which games?** The ones Steam marks for adult sexual content or frequent nudity, and the ones you mark yourself with **Manage → Mark as Private**.

**Is there a game you never want back?** Showing the games takes every adult and private one out of Hidden, including those you hid by hand, because Steam doesn't record why a game is there. Create a Steam collection named **Ignored** and add the games that should stay. From then on, only you can take them out of Hidden. [How hiding games works](docs/hiding.md) ([português](docs/hiding.pt-BR.md)) has every case on one page.

The interface follows the Steam client language: English or Brazilian Portuguese, with English as the fallback.

## Install

You need the Steam desktop client and [Millennium](https://docs.steambrew.app/users/getting-started/installation). The live integration has been verified on Windows.

1. Download **`io.github.ldallacqua.save-state-steam.star`** from the [latest release](https://github.com/ldallacqua/save-state-steam/releases/latest).
2. Exit Steam, then copy the package into `<Steam>/millennium/plugins/`.
3. Open Steam and enable **Save State for Steam** under **Steam → Millennium → Plugins**. Restart Steam to apply the Library hooks.

### Update from 0.4

Update every PC that uses the extension. Version 0.5 only hides games: statuses, scores, the CSV export and the Save State connection are gone.

- Your status collections stay in Steam as ordinary collections, with their games. If one is named `IGNORED`, it is now the collection of games that never come back on their own.
- To keep your scores, sync them to Save State before updating. The local file, `<Steam>/millennium/config/save-state-steam/scores.json`, is left in place.
- If you had connected Save State, disconnect the PC on the site. You can then delete `account.json`, in the same folder.
- Games that were private only on Save State leave Hidden the first time you show the games. Mark them private in Steam to keep covering them.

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
| `npm run shots` | Generates the Library and settings previews in `test/out/`. |
| `npm run check-patches -- "<Steam folder>"` | Checks the hooks against one installed Steam build. |
| `npm run install-plugin` | Builds and installs the package in the detected Millennium installation. |

## Data and compatibility

Steam stores and syncs the **Hidden** and **Ignored** collections and your private marks. The extension keeps its preferences in the local Steam browser profile. It has no server, no account and no telemetry. The only thing it changes in your Steam account is which games are in **Hidden**. Steam's global search and Downloads can still surface those games. Before uninstalling, show the games, or they stay in **Hidden**.

Store games are usually not in the Library, so on Store pages the extension asks Steam's own store API for the content descriptors of the games on the page. The request carries only their app IDs and the Store country, and goes only to Steam. Search results already include the descriptors, so they need no request. The answers stay on this PC for 30 days, so hiding is immediate for games you have already seen.

Steam’s Library internals can change between client builds. The extension waits for the collection store to become ready and provides native fallbacks when its hooks are unavailable. See [Architecture](docs/architecture.md) for the integration boundaries, and [AGENTS.md](AGENTS.md) for the tool-independent contributor guide.

Save State for Steam is an independent extension for Millennium.
