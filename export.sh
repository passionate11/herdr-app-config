#!/usr/bin/env bash
set -euo pipefail

# Export local Herdr App customizations from ~/.config/herdr-app into this repo.
# Excludes machine-local runtime files (sockets, view/window state, telemetry, tab/pane IDs).

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
DST="$REPO_DIR/config"

if [[ ! -d "$SRC" ]]; then
  echo "Error: Herdr App config directory not found: $SRC" >&2
  exit 1
fi

rm -rf "$DST"
mkdir -p "$DST/layouts" "$DST/themes" "$DST/mods" "$DST/patches"

# 1. Core settings & keybindings
for f in settings.json keys.json; do
  if [[ -f "$SRC/$f" ]]; then
    cp "$SRC/$f" "$DST/$f"
  fi
done

# 2. Custom layouts (non-built-in)
for f in "$SRC"/layouts/*.json; do
  [[ -e "$f" ]] || continue
  base="$(basename "$f")"
  case "$base" in
    main.json|terminals.json|win98.json) continue ;;
    *) cp "$f" "$DST/layouts/$base" ;;
  esac
done

# 3. Custom themes (non-built-in)
for f in "$SRC"/themes/*.json; do
  [[ -e "$f" ]] || continue
  base="$(basename "$f")"
  case "$base" in
    atom-one-dark.json|win98.json) continue ;;
    *) cp "$f" "$DST/themes/$base" ;;
  esac
done

# 4. Custom cloned mods (my-*)
for d in "$SRC"/mods/my-*; do
  [[ -d "$d" ]] || continue
  name="$(basename "$d")"
  mkdir -p "$DST/mods/$name"
  rsync -a \
    --exclude='gpui-kit.d.ts' \
    --exclude='jsconfig.json' \
    --exclude='.DS_Store' \
    "$d/" "$DST/mods/$name/"
done

# 5. Built-in UI patches (mixed light sidebar + dark terminal readability fixes)
PATCH_FILES=(
  "mods/prompt/main.js"
  "mods/picker/main.js"
  "mods/help/main.js"
  "mods/files/main.js"
  "mods/changes/main.js"
  "mods/pane/main.js"
  "frame/palette/main.js"
)

for rel in "${PATCH_FILES[@]}"; do
  if [[ -f "$SRC/$rel" ]]; then
    mkdir -p "$DST/patches/$(dirname "$rel")"
    cp "$SRC/$rel" "$DST/patches/$rel"
  fi
done

echo "Exported Herdr App config from $SRC -> $DST"
