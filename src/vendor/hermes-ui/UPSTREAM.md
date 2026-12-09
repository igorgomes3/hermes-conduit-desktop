# Hermes Desktop's controls, for its plugins

A Hermes Desktop plugin draws with the controls Hermes Desktop's plugin SDK
hands it (`Button`, `Dialog`, `Select`, `ToggleRow`, and the rest). So that a
plugin gets the same controls in Conduit, the files behind them are copied
unchanged from
[NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent)
`apps/desktop/src`, under its MIT license (`LICENSE` here).

- Commit: `b862815b3d1c0a78ef80c060bfd7df032f531f36` (2026-12-09)
- Copies: the files listed in `scripts/sync-hermes-ui.sh`. Don't edit them
  here: run `scripts/sync-hermes-ui.sh <commit>` to take newer ones, then fix
  whatever stops compiling.
- `sdk-exports.json`: the names Hermes' plugin SDK exports at that commit,
  written by the same script. `test/hermesKit.test.ts` holds Conduit's kit
  against it, so a name Hermes adds shows up at the next sync.

The copies import one another as `@/…`, which Conduit's build points at this
folder. What they import from the rest of Hermes Desktop is not copied: a
small stand-in is written here, for Conduit, and the sync script leaves those
alone:

- `lib/icons.tsx`: the few icons the controls draw, as inline SVG.
- `i18n/index.ts`: the handful of labels the controls read ("Close", "Copy"),
  through Conduit's own strings.
- `components/ui/codicon.tsx`: Conduit bundles the codicon font already.
- `lib/keybinds/combo.ts`, `lib/keybinds/use-keybind-hint.ts`: how a shortcut
  is spelled; no hint beside a control.
- `lib/browser-zoom.ts`, `lib/clipboard.ts`, `lib/haptics.ts`,
  `hooks/use-media-query.ts`, `store/shell-variant.ts`,
  `app/layout-constants.ts`: the browser's own answers, and Hermes' "portal"
  look always off.

Nothing in Conduit's own screens uses these controls. They load with the
first plugin that is turned on (`src/renderer/src/plugins/controls.ts`), and
their Tailwind classes are compiled as they appear
(`src/renderer/src/plugins/tailwind.ts`).
