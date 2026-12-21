// Market data and the two-week pump price outlook, kept on the prices branch as market.json.
//
// Pump prices follow wholesale fuel, which follows crude oil in pounds, with a lag of
// about two weeks. So the outlook asks: how far has crude (Brent, converted to pence per
// litre) moved recently that hasn't reached the pumps yet? Rises reach the pumps faster
// and more fully than falls ("rockets and feathers"), so falls are passed on at 70%.
// Known tax changes within the window are added on top. News headlines are shown and
// scored for tone, but only ever adjust the confidence, never the number.
//
// This is an indication, not a promise: it can't foresee shocks, and diesel is judged from
// crude too, though its wholesale price can move on its own.

const DAY = 864e5;
const LITRES_PER_BARREL = 158.987;
const VAT = 1.2;
const HORIZON_DAYS = 14;
const FALL_PASS_THROUGH = 0.7;
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; TripXYZ price outlook)' };

// Known changes to tax on fuel. Fuel duty is 52.95p a litre until the temporary 5p cut ends
// on 1 July 2027 (extended in December 2026), then 57.95p: about 6p a litre with VAT.
const EVENTS = [
  {
    date: '2027-07-01', change: 6, grades: ['E10', 'E5', 'B7', 'SDV'],
    title: 'Fuel duty goes back up by 5p a litre (about 6p with VAT) as the temporary cut ends',
    url: 'https://www.gov.uk/government/publications/fuel-duty-extension-to-the-cut-in-rates-to-july-2027/extension-to-the-cut-in-fuel-duty-rates-to-july-2027',
  },
];

const day = (t) => new Date(t).toISOString().slice(0, 10);
const mean = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const r1 = (n) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- downloads
async function getText(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`);
  return r.text();
}

// Daily closes from Yahoo Finance, e.g. BZ=F (Brent futures) or GBPUSD=X.
async function yahoo(symbol) {
  const data = JSON.parse(await getText(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=6mo&interval=1d`));
  const res = data.chart?.result?.[0];
  const t = res?.timestamp || [], c = res?.indicators?.quote?.[0]?.close || [];
  const out = t.map((s, i) => ({ d: day(s * 1000), v: c[i] })).filter((x) => x.v > 0);
  if (!out.length) throw new Error(`No data for ${symbol}`);
  return out;
}

// Brent from the US Federal Reserve (FRED): a fallback, usually a few days behind.
async function fredBrent() {
  const csv = await getText('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DCOILBRENTEU');
  return csv.trim().split('\n').slice(1).map((l) => l.split(',')).map(([d, v]) => ({ d, v: Number(v) })).filter((x) => x.v > 0).slice(-130);
}

// Pound to dollar rates from the European Central Bank, via Frankfurter: a fallback.
async function frankfurter() {
  const from = day(Date.now() - 180 * DAY);
  const data = JSON.parse(await getText(`https://api.frankfurter.app/${from}..?from=GBP&to=USD`));
  return Object.entries(data.rates || {}).map(([d, r]) => ({ d, v: r.USD })).filter((x) => x.v > 0);
}

// Headlines from Google News, newest first.
const NEWS_QUERIES = ['UK petrol prices', 'UK diesel prices', 'Brent crude oil price'];
function parseRss(xml) {
  const text = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
  const tag = (item, name) => { const m = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)); return m ? text(m[1]) : ''; };
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const source = tag(item, 'source');
    let title = tag(item, 'title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    return { title, link: tag(item, 'link'), source, date: day(Date.parse(tag(item, 'pubDate')) || Date.now()) };
  }).filter((x) => x.title && /^https?:\/\//.test(x.link));
}
async function news() {
  const seen = new Set(), out = [];
  for (const q of NEWS_QUERIES) {
    const xml = await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:14d`)}&hl=en-GB&gl=GB&ceid=GB:en`);
    for (const n of parseRss(xml)) {
      const key = n.title.toLowerCase().replace(/\W+/g, ' ').slice(0, 60);
      if (seen.has(key)) continue;
      seen.add(key); out.push({ ...n, topic: q });
    }
  }
  // Take the topics in turn, newest first within each, so UK pump news isn't crowded out
  // by the many more stories about the oil market.
  const byTopic = NEWS_QUERIES.map((q) => out.filter((n) => n.topic === q).sort((a, b) => b.date.localeCompare(a.date)));
  const mixed = [];
  for (let i = 0; mixed.length < out.length; i++) for (const list of byTopic) if (list[i]) mixed.push(list[i]);
  return mixed.slice(0, 30);
}

// Each download is tried in turn; one that fails keeps the last good data.
async function download(previous = {}, log = () => {}) {
  const tryEach = async (label, fns, fallback) => {
    for (const fn of fns) {
      try { return await fn(); } catch (e) { log(`${label}: ${e.message}`); }
    }
    return fallback;
  };
  const brent = await tryEach('Brent', [() => yahoo('BZ=F'), fredBrent], previous.brent || []);
  const fx = await tryEach('GBP/USD', [() => yahoo('GBPUSD=X'), frankfurter], previous.fx || []);
  const headlines = await tryEach('News', [news], previous.news || []);
  return { brent, fx, news: headlines };
}

// ---------------------------------------------------------------- the outlook
const UP = /\b(rise[sn]?|rising|rose|hike[sd]?|surge[sd]?|soar(s|ed|ing)?|jump(s|ed)?|climb(s|ed|ing)?|increase[sd]?|higher|spike[sd]?|rall(y|ies|ied)|advance[sd]?|gain(s|ed)?|tops|rebound(s|ed)?|up by|record high|costs? more|dearer)\b/i;
const DOWN = /\b(fall(s|ing)?|fell|cut(s|ting)?|drop(s|ped|ping)?|plunge[sd]?|slump(s|ed)?|lower|decrease[sd]?|ease[sd]?|easing|cheaper|tumble[sd]?|slide[sd]?|slip(s|ped)?|sink(s|ing)?|retreat(s|ed)?|crash(es|ed)?|down by|lowest)\b/i;
const toneOf = (title) => (UP.test(title) && !DOWN.test(title) ? 1 : DOWN.test(title) && !UP.test(title) ? -1 : 0);

// Crude oil in pence per litre, by day, from Brent in dollars a barrel and the exchange rate.
function crudeSeries(brent, fx) {
  const rates = [...fx].sort((a, b) => a.d.localeCompare(b.d));
  let k = 0, rate = rates[0]?.v;
  return [...brent].sort((a, b) => a.d.localeCompare(b.d)).map((b) => {
    while (k < rates.length && rates[k].d <= b.d) rate = rates[k++].v;
    return rate ? { d: b.d, usd: r1(b.v * 100) / 100, gbpusd: Math.round(rate * 1e4) / 1e4, ppl: r1((b.v / rate / LITRES_PER_BARREL) * 100) } : null;
  }).filter(Boolean);
}

// Mean of the crude price over the days from `from` to `to` days before `end`.
function window(series, end, from, to) {
  const lo = day(end - to * DAY), hi = day(end - from * DAY);
  return mean(series.filter((x) => x.d > lo && x.d <= hi).map((x) => x.ppl));
}

function outlook({ history, crude, news: headlines = [], now = Date.now() }) {
  const points = history?.points || [];
  const last = points[points.length - 1];
  if (!last) return null;
  const until = day(now + HORIZON_DAYS * DAY);

  // Crude moves of the last three weeks that pumps haven't caught up with yet.
  let crudeMove = null, crudeNow = null, crudeThen = null;
  if (crude.length) {
    const end = Date.parse(`${crude[crude.length - 1].d}T12:00:00Z`);
    crudeNow = window(crude, end, 0, 7);
    crudeThen = window(crude, end, 14, 21);
    if (crudeNow != null && crudeThen != null) crudeMove = crudeNow - crudeThen;
  }
  let fromCrude = crudeMove == null ? 0 : crudeMove * VAT;
  if (fromCrude < 0) fromCrude *= FALL_PASS_THROUGH;

  // How the pumps themselves moved in the last two weeks, for context.
  const twoWeeksAgo = points.filter((p) => p.d <= day(now - HORIZON_DAYS * DAY)).pop();

  const recent = headlines.filter((n) => n.date >= day(now - 10 * DAY));
  const tones = recent.map((n) => toneOf(n.title));
  const tone = tones.length ? mean(tones) : 0;

  const events = EVENTS.filter((e) => e.date > day(now) && e.date <= until);
  const grades = {};
  for (const g of ['E10', 'B7']) {
    if (!last[g]) continue;
    const duty = events.filter((e) => e.grades.includes(g)).reduce((n, e) => n + e.change, 0);
    const change = fromCrude + duty;
    const spread = 1 + Math.abs(fromCrude) * 0.4;
    grades[g] = {
      now: last[g], change: r1(change), low: r1(last[g] + change - spread), high: r1(last[g] + change + spread),
      past: twoWeeksAgo?.[g] ? r1(last[g] - twoWeeksAgo[g]) : null,
    };
  }
  const main = grades.E10?.change ?? grades.B7?.change ?? 0;
  const direction = main > 0.75 ? 'up' : main < -0.75 ? 'down' : 'flat';
  const agrees = (direction === 'up' && tone > 0.15) || (direction === 'down' && tone < -0.15) || (direction === 'flat' && Math.abs(tone) <= 0.15);
  const confidence = crudeMove == null ? 'low' : agrees && Math.abs(main) > 1.5 ? 'medium' : 'low';

  const drivers = [];
  if (crudeMove != null) {
    const dir = crudeMove > 0.2 ? 'up' : crudeMove < -0.2 ? 'down' : 'steady';
    drivers.push({
      kind: 'crude', effect: r1(fromCrude),
      text: dir === 'steady'
        ? `Crude oil is steady in pounds (about ${r1(crudeNow)}p a litre), so there is little new pressure on pump prices.`
        : `Crude oil in pounds is ${dir} ${r1(Math.abs(crudeMove))}p a litre on three weeks ago (now about ${r1(crudeNow)}p). Pump prices usually follow within two weeks${crudeMove < 0 ? ', though cuts tend to be passed on more slowly than rises' : ''}.`,
    });
  } else {
    drivers.push({ kind: 'crude', effect: 0, text: 'Oil price data is unavailable, so the outlook only covers known tax changes.' });
  }
  for (const e of events) drivers.push({ kind: 'tax', effect: e.change, text: `${e.title} on ${e.date}.`, url: e.url });
  if (recent.length) {
    const word = tone > 0.15 ? 'mostly about rising prices' : tone < -0.15 ? 'mostly about falling prices' : 'mixed';
    drivers.push({ kind: 'news', effect: null, text: `Fuel and oil headlines over the last 10 days are ${word} (${recent.length} stories).` });
  }

  return {
    horizonDays: HORIZON_DAYS, from: last.d, until, direction, confidence, grades, drivers,
    crude: crudeMove == null ? null : { now: r1(crudeNow), then: r1(crudeThen), move: r1(crudeMove) },
    newsTone: Math.round(tone * 100) / 100,
    upcoming: EVENTS.filter((e) => e.date > day(now)),
  };
}

// Build market.json from the latest history, reusing the previous file's inputs if they are
// recent (prices are uploaded every 30 minutes, but markets and news needn't be fetched as often).
async function build({ history, previous, now = Date.now(), log, refreshHours = 2 }) {
  let inputs = previous?.inputs;
  const age = inputs?.at ? (now - Date.parse(inputs.at)) / 36e5 : Infinity;
  const missing = !inputs?.brent?.length || !inputs?.fx?.length || !inputs?.news?.length;
  if (!inputs || age >= refreshHours || missing) {
    const got = await download(inputs || {}, log);
    inputs = { at: new Date(now).toISOString(), ...got };
  }
  const crude = crudeSeries(inputs.brent, inputs.fx);
  const headlines = inputs.news.map((n) => ({ ...n, tone: toneOf(n.title) }));
  return {
    updatedAt: new Date(now).toISOString(),
    inputs,
    crude: crude.slice(-120),
    news: headlines.slice(0, 12),
    outlook: outlook({ history, crude, news: headlines, now }),
  };
}

module.exports = { build, outlook, crudeSeries, parseRss, toneOf, EVENTS, download };
