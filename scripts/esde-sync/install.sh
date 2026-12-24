#!/data/data/com.termux/files/usr/bin/bash
# Installs (or updates) the ES-DE ↔ Lasci's Board sync in Termux. Safe to run again.
#
#   bash install.sh [--url https://<project>.supabase.co] [--new-secret]
#
# Run it with bash from the folder that holds these files (a download folder,
# or the SD copy in <card>/ES-DE/scripts/esde-sync/). It:
#   - copies the scripts to ~/.local/share/esde-sync (the real copy, private to Termux),
#   - writes ~/.config/esde-sync/config.json (the board address only),
#   - asks for the device secret at a hidden prompt, only when it is not saved yet
#     (--new-secret asks again and replaces the saved one),
#   - installs the Termux:Tasker script ~/.termux/tasker/board-sync,
#   - keeps a copy of itself and the scripts on the card,
#   - removes unfinished backups (.partial-*.tar.gz) a stopped sync left behind,
#   - checks the setup (doctor) and does a dry run that writes nothing.
# The secret is never printed and never copied to the card.
set -euo pipefail
umask 077

source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
app_dir="$HOME/.local/share/esde-sync"
config_dir="$HOME/.config/esde-sync"
state_dir="$HOME/.local/state/esde-sync"
tasker_dir="$HOME/.termux/tasker"
files=(board_sync.py esde_reader.py board_client.py sync_state.py backups.py play_queue.py health.py rom_hashes.py install.sh)
url="${SUPABASE_URL:-https://hsaedwwqpcjizeozjbch.supabase.co}"
backup_dir="${ESDE_SYNC_BACKUP_DIR:-/storage/emulated/0/Saves/es-de-gamelists}"
new_secret=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --url)
      [ "$#" -ge 2 ] || { echo "--url needs an address"; exit 1; }
      url="$2"; shift 2 ;;
    --new-secret) new_secret=1; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done
url="${url%/}"
if ! [[ "$url" =~ ^https://[a-z0-9-]+\.supabase\.co$ ]]; then
  echo "The board address must look like https://<project>.supabase.co"
  exit 1
fi
for file in "${files[@]}" termux-tasker/board-sync; do
  test -f "$source_dir/$file" || { echo "Missing file next to install.sh: $file"; exit 1; }
done

command -v python3 >/dev/null 2>&1 || pkg install -y python
mkdir -p "$app_dir" "$config_dir" "$state_dir" "$tasker_dir"
chmod 700 "$app_dir" "$config_dir" "$state_dir"

rm -rf "$app_dir/__pycache__"

if [ "$source_dir" != "$(cd -- "$app_dir" && pwd -P)" ]; then
  for file in "${files[@]}"; do
    install -m 600 "$source_dir/$file" "$app_dir/$file"
  done
  mkdir -p "$app_dir/termux-tasker"
  install -m 700 "$source_dir/termux-tasker/board-sync" "$app_dir/termux-tasker/board-sync"
fi
chmod 700 "$app_dir/board_sync.py" "$app_dir/install.sh"
install -m 700 "$source_dir/termux-tasker/board-sync" "$tasker_dir/board-sync"

printf '{"url":"%s"}\n' "$url" > "$config_dir/config.json.tmp"
mv -f "$config_dir/config.json.tmp" "$config_dir/config.json"
chmod 600 "$config_dir/config.json"

if [ "$new_secret" -eq 1 ] || [ ! -s "$config_dir/secret" ]; then
  secret=""
  [ "$new_secret" -eq 1 ] || secret="${ESDE_SYNC_SECRET:-}"
  if [ -z "$secret" ]; then
    read -r -s -p 'Device secret (ESDE_SYNC_SECRET, hidden while typing): ' secret
    echo
  fi
  if ! [[ "$secret" =~ ^[!-~]{8,512}$ ]]; then
    echo "The secret must be 8 to 512 characters without spaces; nothing was changed."
    exit 1
  fi
  printf '%s' "$secret" > "$config_dir/secret.tmp"
  mv -f "$config_dir/secret.tmp" "$config_dir/secret"
  unset secret
  echo "Device secret saved."
fi
chmod 600 "$config_dir/secret"
echo "Installed in $app_dir"

for partial in "$backup_dir"/.partial-*.tar.gz; do
  if [ -f "$partial" ] && [ ! -L "$partial" ]; then
    rm -f -- "$partial"
    echo "Removed an unfinished backup: $partial"
  fi
done

# The SD copy: a spare, never the one that runs. Skipped when running from it.
if esde_dir="$(python3 "$app_dir/board_sync.py" card)"; then
  copy_dir="$esde_dir/scripts/esde-sync"
  if [ "$(cd -- "$copy_dir" 2>/dev/null && pwd -P || true)" != "$source_dir" ]; then
    mkdir -p "$copy_dir/termux-tasker"
    for file in "${files[@]}"; do cp -f "$source_dir/$file" "$copy_dir/$file"; done
    cp -f "$source_dir/termux-tasker/board-sync" "$copy_dir/termux-tasker/board-sync"
    echo "Spare copy on the card: $copy_dir"
  fi
else
  echo "No card found, so no spare copy on it this time."
fi

ok=0
python3 "$app_dir/board_sync.py" doctor || ok=1
echo "Dry run (reads only, writes nothing):"
python3 "$app_dir/board_sync.py" sync --dry-run || ok=1
if [ "$ok" -ne 0 ]; then
  echo "Installed, but fix the points above, then run: bash $app_dir/install.sh"
  echo "(the secret is saved; it is not asked again)"
  exit 1
fi
echo "Ready — in Tasker, the Lascis Board Sync project runs board-sync with sleep when the screen turns off (profile Board Sync - Screen Off) and from the Lascis Board widget's buttons (after adding the widget, run its Board Widget task once)."
