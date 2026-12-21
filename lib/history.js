// Daily typical (median) pump prices, kept on the prices branch as history.json.
//
// Each station's timestamp is when its price last changed. Between two price files, a
// station that changed is taken to have moved steadily from its old price to its new one
// over the time up to that change, so the days in between (when the Mac was asleep, say)
// can be estimated using every station. Those days are marked `est`.
const TripGeo = require('../public/geo.js');

const GRADES = TripGeo.GRADES;
const DAY = 864e5;
const MIN_STATIONS = 100;

// The calendar day in the UK for a time, as YYYY-MM-DD.
const ukDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const median = (v) => {
  if (!v.length) return null;
  v.sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : Math.round(((v[m - 1] + v[m]) / 2) * 10) / 10;
};

// A full day's point from one price file: every station's current price.
function pointFrom(data) {
  const stations = TripGeo.decode(data);
  const p = { d: ukDay(Date.parse(data.updatedAt)), n: stations.length };
  for (const g of GRADES) p[g] = median(stations.map((s) => s.prices[g]).filter(Boolean));
  return p;
}

// Points for the days from `fromDay` to `toDay` (inclusive) between an earlier and a later
// price file.
function reconstruct(before, after, fromDay, toDay) {
  const old = new Map(TripGeo.decode(before).map((s) => [s.id, s.prices]));
  const now = TripGeo.decode(after), T0 = Date.parse(before.updatedAt);
  const out = [];
  for (let t = Date.parse(`${fromDay}T12:00:00Z`); ukDay(t) <= toDay; t += DAY) {
    const day = ukDay(t), end = Date.parse(`${day}T23:59:59Z`);
    const prices = [];
    for (const s of now) {
      const u = Date.parse(s.updated), was = old.get(s.id);
      if (!(u > end)) { prices.push(s.prices); continue; }
      if (!was) continue;
      // Part way from the old price to the new one, by time.
      const f = u > T0 ? Math.max(0, Math.min(1, (end - T0) / (u - T0))) : 1;
      const p = {};
      for (const g of GRADES) {
        if (was[g] && s.prices[g]) p[g] = Math.round((was[g] + (s.prices[g] - was[g]) * f) * 10) / 10;
        else if (was[g]) p[g] = was[g];
      }
      prices.push(p);
    }
    if (prices.length < MIN_STATIONS) continue;
    const point = { d: day, n: prices.length, est: true };
    for (const g of GRADES) point[g] = median(prices.map((x) => x[g]).filter(Boolean));
    out.push(point);
  }
  return out;
}

// Add the latest price file to the history: today's point is replaced by the newest full
// figure, and any days missed since the last point are filled in between the previous
// price file and this one.
function update(history, data, previous) {
  const points = [...(history?.points || [])];
  const today = pointFrom(data);
  const last = points[points.length - 1];
  if (last && last.d < today.d) {
    const next = ukDay(Date.parse(`${last.d}T12:00:00Z`) + DAY);
    const yesterday = ukDay(Date.parse(`${today.d}T12:00:00Z`) - DAY);
    if (previous && next <= yesterday) points.push(...reconstruct(previous, data, next, yesterday));
  }
  while (points.length && points[points.length - 1].d >= today.d) points.pop();
  points.push(today);
  return { updatedAt: data.updatedAt, grades: GRADES, points };
}

module.exports = { update, reconstruct, pointFrom, ukDay };
