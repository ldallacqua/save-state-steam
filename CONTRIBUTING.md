# Contributing

Start with the setup commands in the [README](README.md#develop) and the repository map in [AGENTS.md](AGENTS.md). All contributors use the same scripts and test fixtures.

## Verify a change

1. Run `npm run verify`. Add a focused regression check when changing behavior. Use fictional game names, app IDs, and collection names in fixtures.
2. For a Lua patch or a Steam-specific UI issue, run `npm run check-patches -- "<Steam folder>"` on the affected build when you have access to it.
3. For a live test, install explicitly with `npm run install-plugin`, enable the extension, and restart Steam. Open the Library, press the panic button, check the games in Steam's Hidden collection, and press Ctrl+Shift+A. This changes the account's Hidden collection on every device: note what was in it first, and restore it afterwards.
4. For a preview change, run `npm run shots` and inspect the output in `test/out/`. The checked-in README preview is the synthetic `settings-steam-hidden-en.png` rendered by that command. The `settings-*.png` files show the settings panel, including the diagnostics states, inside a mock of Millennium's settings drawer. `test/harness.css` copies Steam's Field rules at the drawer's measured card width, so check that text still fits before changing panel copy.

## File a bug

Include the steps, expected result, and actual result. In the extension settings, open **Diagnostics**, choose **Copy report**, and paste the report. It lists the extension version, Millennium version, Steam client build, and the state of each integration, and it leaves out game and collection names. Without the report, include the extension version, Steam client build, and Millennium version. For a Library rendering crash, include the first stack trace and any lines that reference the package ID. Redact account IDs, local paths, and game lists. Use a minimal synthetic fixture if the issue depends on which games are hidden.
