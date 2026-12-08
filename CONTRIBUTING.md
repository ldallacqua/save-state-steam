# Contributing

Start with the setup commands in the [README](README.md#develop) and the repository map in [AGENTS.md](AGENTS.md). All contributors use the same scripts and test fixtures.

## Verify a change

1. Run `npm run verify`. Add a focused regression check when changing behavior. Use fictional game names, app IDs, and collection names in fixtures.
2. For a Lua patch or a Steam-specific UI issue, run `npm run check-patches -- "<Steam folder>"` on the affected build when you have access to it.
3. For a live test, install explicitly with `npm run install-plugin`, enable the extension, and restart Steam. Open the Library, verify a badge on a game with a status, and open the picker and right-click submenu. Use a test collection for mutation checks and restore it afterwards.
4. For a preview change, run `npm run shots` and inspect the output in `test/out/`. The checked-in README preview is the synthetic `visual.png` rendered by that command.

## File a bug

Include the steps, expected result, actual result, extension version, Steam client build, and Millennium version. For a Library rendering crash, include the first stack trace and any lines that reference the package ID. Redact account IDs, local paths, and game lists. Use a minimal synthetic fixture if the issue depends on collection membership.
