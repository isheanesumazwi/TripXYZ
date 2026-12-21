// Downloads oil prices, exchange rates and fuel news, and works out the price outlook.
// Usage: node scripts/update-market.js history.json market-out.json [previous-market.json]
const fs = require('fs');
const market = require('../lib/market');

const [historyFile, out, prevFile] = process.argv.slice(2);
if (!historyFile || !out) {
  console.error('Usage: node scripts/update-market.js history.json market-out.json [previous-market.json]');
  process.exit(1);
}
const read = (f) => (f && fs.existsSync(f) && fs.statSync(f).size ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);

(async () => {
  const data = await market.build({
    history: read(historyFile), previous: read(prevFile),
    log: (m) => console.error(`  ${m}`),
  });
  fs.writeFileSync(out, JSON.stringify(data));
  const o = data.outlook;
  console.log(`Market: ${data.crude.length} days of crude, ${data.news.length} headlines; outlook ${o ? `${o.direction} (${o.confidence})` : 'none'}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
