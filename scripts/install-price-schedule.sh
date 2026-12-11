#!/bin/zsh
# Sets this Mac up to publish fuel prices every 30 minutes (see publish-prices.sh).
# Run from the project folder: zsh scripts/install-price-schedule.sh
# Remove with: launchctl bootout gui/$(id -u)/com.tripxyz.prices
set -euo pipefail

BASE="$HOME/Library/Application Support/TripXYZ"
REPO="$BASE/repo"
LABEL="com.tripxyz.prices"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/tripxyz-prices.log"
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"

mkdir -p "$BASE" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"

# A separate copy of the repo, outside Desktop: macOS stops background jobs reading
# Desktop, and this way the job never touches work in progress.
[[ -d "$REPO/.git" ]] || git clone --quiet "$(git -C "$PROJECT" remote get-url origin)" "$REPO"

# Only the two Fuel Finder settings are copied, readable by this user only.
grep -E '^FUEL_FINDER_(CLIENT_ID|CLIENT_SECRET)=' "$PROJECT/.env" > "$BASE/fuel-finder.env"
chmod 600 "$BASE/fuel-finder.env"
[[ $(wc -l < "$BASE/fuel-finder.env") -eq 2 ]] || { echo "Set FUEL_FINDER_CLIENT_ID and FUEL_FINDER_CLIENT_SECRET in .env first."; exit 1; }

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/zsh</string><string>$REPO/scripts/publish-prices.sh</string></array>
  <key>StartInterval</key><integer>1800</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed. Prices publish every 30 minutes while this Mac is awake. Log: $LOG"
