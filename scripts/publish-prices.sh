#!/bin/zsh
# Downloads live fuel prices on this Mac and publishes them to the website.
#
# The Fuel Finder API refuses requests from GitHub Actions and Netlify, so the price
# download runs here instead. The prices go to the `prices` branch as a single commit
# that is replaced each time, then the Pages workflow is started to publish them.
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

OUT="$(mktemp -d)/stations.json"
trap 'rm -rf "$(dirname "$OUT")"' EXIT
node --env-file="$BASE/fuel-finder.env" scripts/update-prices.js "$OUT" >/dev/null

# Build a one-file commit without touching the working copy, and replace the branch with it.
blob=$(git hash-object -w "$OUT")
tree=$(printf '100644 blob %s\tstations.json\n' "$blob" | git mktree)
commit=$(git commit-tree "$tree" -m "Fuel prices $(date -u +%Y-%m-%dT%H:%MZ)")
git push --quiet --force origin "${commit}:refs/heads/prices"

gh workflow run pages.yml --ref main --repo "$REPO_SLUG"
echo "$(date '+%F %T') published $(node -e 'console.log(require(process.argv[1]).stations.length)' "$OUT") stations"
