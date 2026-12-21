// Adds the latest price file to the daily price history.
// Usage: node scripts/update-history.js stations.json history-out.json [previous-history.json] [previous-stations.json]
const fs = require('fs');
const path = require('path');
const history = require('../lib/history');

const [file, out, prevHistory, prevStations] = process.argv.slice(2);
if (!file || !out) {
  console.error('Usage: node scripts/update-history.js stations.json history-out.json [previous-history.json] [previous-stations.json]');
  process.exit(1);
}
const read = (f) => (f && fs.existsSync(f) && fs.statSync(f).size ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
// Without a previous history, start from the one published with the site.
const before = read(prevHistory) || read(path.join(__dirname, '..', 'public', 'data', 'history.json'));
const next = history.update(before, read(file), read(prevStations));
fs.writeFileSync(out, JSON.stringify(next));
const last = next.points[next.points.length - 1];
console.log(`History: ${next.points.length} days, ${last.d}: E10 ${last.E10}p, B7 ${last.B7}p`);
