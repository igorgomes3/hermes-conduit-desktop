#!/usr/bin/env bash
# Copies Hermes Desktop's UI components (what its plugin SDK hands plugins)
# from Hermes Agent at one commit, unchanged, into src/vendor/hermes-ui.
#
#   scripts/sync-hermes-ui.sh <commit-or-tag>
#
# Only the files listed here are copied. What they import from the rest of
# Hermes Desktop is written here, in the same folder (UPSTREAM.md lists
# those), and is left alone by this script. It also writes sdk-exports.json,
# the names Hermes' plugin SDK exports at that commit.
set -euo pipefail
ref="${1:?usage: sync-hermes-ui.sh <commit-or-tag>}"
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="$root/src/vendor/hermes-ui"
files=(
  components/ui/action-status.tsx
  components/ui/badge.tsx
  components/ui/button.tsx
  components/ui/checkbox.tsx
  components/ui/color-swatches.tsx
  components/ui/confirm-dialog.tsx
  components/ui/context-menu.tsx
  components/ui/control.ts
  components/ui/copy-button.tsx
  components/ui/decode-text.tsx
  components/ui/dialog-portal-context.ts
  components/ui/dialog.tsx
  components/ui/disclosure-caret.tsx
  components/ui/dropdown-menu.tsx
  components/ui/empty-state.tsx
  components/ui/error-state.tsx
  components/ui/fade-scroll.tsx
  components/ui/input.tsx
  components/ui/kbd.tsx
  components/ui/log-view.tsx
  components/ui/menu.ts
  components/ui/popover.tsx
  components/ui/row-button.tsx
  components/ui/scroll-area.tsx
  components/ui/search-field.tsx
  components/ui/segmented-control.tsx
  components/ui/select.tsx
  components/ui/separator.tsx
  components/ui/skeleton.tsx
  components/ui/switch.tsx
  components/ui/tabs.tsx
  components/ui/textarea.tsx
  components/ui/tooltip-placement.ts
  components/ui/tooltip.css
  components/ui/tooltip.tsx
  app/settings/primitives.tsx
  app/chat/composer/control-classes.ts
  hooks/use-grab-scroll.ts
  lib/ime.ts
  lib/input-modality.ts
  lib/lru-cache.ts
  lib/profile-color.ts
  lib/time.ts
  lib/utils.ts
)
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git clone --quiet --filter=blob:none --no-checkout "${HERMES_REPO:-https://github.com/NousResearch/hermes-agent}" "$tmp/ha"
git -C "$tmp/ha" checkout --quiet "$ref" -- LICENSE apps/desktop/src/sdk/index.ts apps/desktop/src/sdk/areas.ts $(printf 'apps/desktop/src/%s ' "${files[@]}")
for f in "${files[@]}"; do
  mkdir -p "$dest/$(dirname "$f")"
  cp "$tmp/ha/apps/desktop/src/$f" "$dest/$f"
done
cp "$tmp/ha/LICENSE" "$dest/LICENSE"
# What the SDK hands a plugin at this commit, for test/hermesKit.test.ts: a name
# Hermes added since the last sync fails there until Conduit's kit has it, or
# the test's list of names not there yet does.
node "$root/scripts/hermes-sdk-exports.mjs" "$tmp/ha/apps/desktop/src" > "$dest/sdk-exports.json"
sha="$(git -C "$tmp/ha" rev-parse "$ref")"
sed -i.bak -E "s/^- Commit: .*/- Commit: \`$sha\` ($(date -u +%Y-%m-%d))/" "$dest/UPSTREAM.md" && rm -f "$dest/UPSTREAM.md.bak"
echo "Synced hermes-ui to $sha"
