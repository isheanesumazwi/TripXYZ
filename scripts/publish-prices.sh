#!/bin/zsh
# Downloads live fuel prices on this Mac and publishes them to the website.
#
# The Fuel Finder API refuses requests from GitHub Actions and Netlify, so the price
# download runs here instead. The prices go to the `prices` branch as a single commit
# that is replaced each time, then the Pages workflow is started to publish them.
#
# The branch also holds the daily price history (history.json) and the oil prices, news
# and price outlook (market.json). Each run reads the last copies and adds to them.
#
# Runs from its own copy of the repo (see install-price-schedule.sh), every 30 minutes.
set -euo pipefail
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.local/bin:/usr/bin:/bin"

BASE="${TRIPXYZ_HOME:-$HOME/Library/Application Support/TripXYZ}"
REPO="$BASE/repo"
REPO_SLUG="isheanesumazwi/TripXYZ"
cd "$REPO"

# Use the latest download code from main.
git fetch --quiet origin main
git reset --quiet --hard origin/main

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
OUT="$WORK/stations.json"

# The last published files, if there are any.
if git fetch --quiet origin prices 2>/dev/null; then
  for f in stations history market; do
    git show "origin/prices:$f.json" > "$WORK/prev-$f.json" 2>/dev/null || rm -f "$WORK/prev-$f.json"
  done
fi

node --env-file="$BASE/fuel-finder.env" scripts/update-prices.js "$OUT" >/dev/null
node scripts/update-history.js "$OUT" "$WORK/history.json" "$WORK/prev-history.json" "$WORK/prev-stations.json"
# The outlook is a bonus: if it fails, the prices are still published.
node scripts/update-market.js "$WORK/history.json" "$WORK/market.json" "$WORK/prev-market.json" \
  || { echo "market update failed"; [ -f "$WORK/prev-market.json" ] && cp "$WORK/prev-market.json" "$WORK/market.json"; } || true

# Build a commit of the files without touching the working copy, and replace the branch with it.
tree=$(
  for f in stations history market; do
    if [ -s "$WORK/$f.json" ]; then
      printf '100644 blob %s\t%s.json\n' "$(git hash-object -w "$WORK/$f.json")" "$f"
    fi
  done | git mktree
)
commit=$(git commit-tree "$tree" -m "Fuel prices $(date -u +%Y-%m-%dT%H:%MZ)")
git push --quiet --force origin "${commit}:refs/heads/prices"

gh workflow run pages.yml --ref main --repo "$REPO_SLUG"
echo "$(date '+%F %T') published $(node -e 'console.log(require(process.argv[1]).stations.length)' "$OUT") stations"
