#!/usr/bin/env bash
set -euo pipefail

# Apply Herdr App customizations from this repo into ~/.config/herdr-app.
# Preserves machine-local runtime files (socket, view/window state, active tabs/panes, waiting/pinned IDs).

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$REPO_DIR/config"
DST="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
NO_PATCHES=false
NO_SETTINGS=false
NATIVE_TOAST=false

for arg in "$@"; do
  case "$arg" in
    --no-patches) NO_PATCHES=true ;;
    --no-settings) NO_SETTINGS=true ;;
    --native-toast) NATIVE_TOAST=true ;;
    -h|--help)
      cat <<'EOF'
Usage: ./apply.sh [--native-toast] [--no-patches] [--no-settings]

Options:
  --native-toast  Keep Herdr's built-in agent completion toasts (recommended if you do NOT use Chief)
  --no-patches    Skip in-place readability patch on built-in UI mods/frame files
  --no-settings   Skip overwriting settings.json and keys.json
EOF
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ ! -d "$SRC" ]]; then
  echo "Error: config directory not found in repo: $SRC" >&2
  exit 1
fi

mkdir -p "$DST/layouts" "$DST/themes" "$DST/mods"

# Backup existing modified files before overwriting
BACKUP_DIR="$DST/.backup-$(date +%Y%m%d-%H%M%S)"
backed_up=false
backup_file() {
  local target="$1"
  if [[ -f "$target" ]]; then
    if [[ "$backed_up" == "false" ]]; then
      mkdir -p "$BACKUP_DIR"
      backed_up=true
    fi
    local rel="${target#$DST/}"
    mkdir -p "$BACKUP_DIR/$(dirname "$rel")"
    cp "$target" "$BACKUP_DIR/$rel"
  fi
}

# 1. Core settings & keybindings
if [[ "$NO_SETTINGS" == "false" ]]; then
  for f in settings.json keys.json; do
    if [[ -f "$SRC/$f" ]]; then
      backup_file "$DST/$f"
      cp "$SRC/$f" "$DST/$f"
    fi
  done
fi

# 2. Custom layouts
for f in "$SRC"/layouts/*.json; do
  [[ -e "$f" ]] || continue
  cp "$f" "$DST/layouts/$(basename "$f")"
done

if [[ "$NATIVE_TOAST" == "true" && -f "$DST/layouts/my-main.json" ]]; then
  python3 - "$DST/layouts/my-main.json" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
data = json.loads(p.read_text(encoding="utf-8"))
data.pop("toast", None)
p.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
PY
  echo "Enabled native Herdr toasts (removed my-toast override from my-main.json)."
fi

# 3. Custom themes
for f in "$SRC"/themes/*.json; do
  [[ -e "$f" ]] || continue
  cp "$f" "$DST/themes/$(basename "$f")"
done

# 4. Custom mods (my-*)
for d in "$SRC"/mods/*; do
  [[ -d "$d" ]] || continue
  name="$(basename "$d")"
  mkdir -p "$DST/mods/$name"
  rsync -a --delete \
    --exclude='gpui-kit.d.ts' \
    --exclude='jsconfig.json' \
    "$d/" "$DST/mods/$name/"
done

# 5. Built-in UI readability patch (light sidebar + dark terminal input/panel bg fix)
# Patches only `.bg(t.background)` -> `.bg(t.surface)` in-place so upstream Herdr updates are preserved.
if [[ "$NO_PATCHES" == "false" ]]; then
  PATCH_FILES=(
    "frame/palette/main.js"
    "mods/prompt/main.js"
    "mods/picker/main.js"
    "mods/help/main.js"
    "mods/files/main.js"
    "mods/changes/main.js"
  )
  for rel in "${PATCH_FILES[@]}"; do
    target="$DST/$rel"
    if [[ ! -f "$target" ]]; then
      echo "Skipping patch (target not initialized yet, open Herdr App once then re-run): $rel"
      continue
    fi
    if grep -Fq '.bg(t.background)' "$target"; then
      backup_file "$target"
      python3 - "$target" <<'PY'
import pathlib, sys
p = pathlib.Path(sys.argv[1])
text = p.read_text(encoding="utf-8")
updated = text.replace(".bg(t.background)", ".bg(t.surface)")
if updated != text:
    p.write_text(updated, encoding="utf-8")
PY
    fi
  done
fi

# 6. Ensure layout & grouped agent sort defaults in shared.json (preserving machine-specific IDs)
python3 - "$DST/shared.json" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
data = {}
if p.exists():
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        data = {}
data["layout"] = "my-main"
data.setdefault("agents.sort", "grouped")
p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
PY

# 7. Hot-apply if herdr-app is currently running
if command -v herdr-app >/dev/null 2>&1 && [[ -S "$DST/herdr-app.sock" ]]; then
  herdr-app do layout.switch '{"name":"my-main"}' >/dev/null 2>&1 || true
  herdr-app do app.theme '{"name":"catppuccin-soft-sidebar"}' >/dev/null 2>&1 || true
  echo "Hot-applied layout 'my-main' and theme 'catppuccin-soft-sidebar' to running Herdr App."
else
  echo "Herdr App is not currently running; config will take effect on next launch."
fi

if [[ "$backed_up" == "true" ]]; then
  echo "Backed up previous files to: $BACKUP_DIR"
fi
echo "Done! Herdr App config applied to $DST."
