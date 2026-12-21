// Line chart of typical UK pump prices over time, with the two-week outlook as a dashed
// line and a shaded range. Plain SVG, redrawn to fit its box whenever that changes size.
(function () {
  'use strict';

  const SERIES = { E10: { name: 'Petrol (E10)', cls: 'petrol' }, B7: { name: 'Diesel (B7)', cls: 'diesel' } };
  const DAY = 864e5;
  const ns = 'http://www.w3.org/2000/svg';
  const t = (d) => Date.parse(`${d}T12:00:00Z`);
  const fmtDay = (ms, year) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const p1 = (n) => n.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  function el(name, attrs = {}, parent) {
    const e = document.createElementNS(ns, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }

  function draw(box, { history, outlook, fuel }) {
    box.innerHTML = '';
    const points = (history?.points || []).filter((p) => p.E10 || p.B7);
    if (points.length < 2) {
      box.innerHTML = '<p class="stops-sub">Not enough price history yet. A point is added with every price download.</p>';
      return;
    }
    const grades = fuel === 'both' ? ['E10', 'B7'] : [fuel];
    const fc = outlook?.crude ? outlook : null;
    const W = Math.max(280, box.clientWidth), H = Math.max(200, box.clientHeight);
    const pad = { l: 44, r: 54, t: 14, b: 28 };

    const x0 = t(points[0].d), xLast = t(points[points.length - 1].d);
    const x1 = fc ? Math.max(xLast, t(fc.until)) : xLast;
    const vals = [];
    for (const g of grades) {
      for (const p of points) if (p[g]) vals.push(p[g]);
      const o = fc?.grades?.[g];
      if (o) vals.push(o.low, o.high);
    }
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const step = hi - lo > 40 ? 10 : hi - lo > 12 ? 5 : 2;
    lo = Math.floor((lo - 1) / step) * step; hi = Math.ceil((hi + 1) / step) * step;

    const X = (ms) => pad.l + ((ms - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
    const Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, box);
    for (let v = lo; v <= hi; v += step) {
      el('line', { x1: pad.l, x2: W - pad.r, y1: Y(v), y2: Y(v), class: 'grid-line' }, svg);
      el('text', { x: pad.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'axis' }, svg).textContent = `${v}p`;
    }
    // Date labels, spaced to fit.
    const span = (x1 - x0) / DAY, every = Math.max(1, Math.ceil(span / Math.max(2, Math.floor((W - pad.l - pad.r) / 70))));
    for (let ms = x0; ms <= x1; ms += every * DAY) {
      el('text', { x: X(ms), y: H - 8, 'text-anchor': 'middle', class: 'axis' }, svg).textContent = fmtDay(ms);
    }
    if (fc) el('line', { x1: X(xLast), x2: X(xLast), y1: pad.t, y2: H - pad.b, class: 'today' }, svg);

    for (const g of grades) {
      const cls = SERIES[g].cls, pts = points.filter((p) => p[g]);
      // Solid where both ends are real readings, dotted where either is an estimate.
      let solid = '', dotted = '';
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const seg = `M${X(t(a.d))},${Y(a[g])}L${X(t(b.d))},${Y(b[g])}`;
        if (a.est || b.est) dotted += seg; else solid += seg;
      }
      if (solid) el('path', { d: solid, class: `series ${cls}` }, svg);
      if (dotted) el('path', { d: dotted, class: `series est ${cls}` }, svg);

      const last = pts[pts.length - 1], o = fc?.grades?.[g];
      if (o) {
        const xa = X(t(last.d)), xb = X(t(fc.until));
        el('path', { d: `M${xa},${Y(last[g])}L${xb},${Y(o.high)}L${xb},${Y(o.low)}Z`, class: `band ${cls}` }, svg);
        el('path', { d: `M${xa},${Y(last[g])}L${xb},${Y(o.now + o.change)}`, class: `series fc ${cls}` }, svg);
      }
      el('circle', { cx: X(t(last.d)), cy: Y(last[g]), r: 4, class: `dot ${cls}` }, svg);
      const lx = o ? X(t(fc.until)) + 6 : X(t(last.d)) + 8;
      const ly = o ? Y(o.now + o.change) : Y(last[g]);
      el('text', { x: lx, y: ly + 4, class: `label ${cls}` }, svg).textContent = `${p1(o ? o.now + o.change : last[g])}p`;
    }

    // Hover or touch: the nearest day's figures.
    const tip = document.createElement('div');
    tip.className = 'chart-tip hidden';
    box.appendChild(tip);
    const guide = el('line', { y1: pad.t, y2: H - pad.b, class: 'hover-line', visibility: 'hidden' }, svg);
    const show = (clientX) => {
      const r = box.getBoundingClientRect();
      const mx = ((clientX - r.left) / r.width) * W;
      const ms = x0 + ((mx - pad.l) / (W - pad.l - pad.r)) * (x1 - x0);
      let html;
      let gx;
      if (fc && ms > xLast + DAY / 2) {
        gx = X(t(fc.until));
        html = `<div><b>Outlook to ${fmtDay(t(fc.until))}</b></div>` + grades.filter((g) => fc.grades[g]).map((g) => {
          const o = fc.grades[g];
          return `<div><span class="sw" style="background:var(--${g === 'E10' ? 'green' : 'chart-diesel'})"></span>${SERIES[g].name}: <b>${p1(o.low)}–${p1(o.high)}p</b></div>`;
        }).join('');
      } else {
        const p = points.reduce((b, q) => (Math.abs(t(q.d) - ms) < Math.abs(t(b.d) - ms) ? q : b), points[0]);
        gx = X(t(p.d));
        html = `<div><b>${fmtDay(t(p.d), true)}</b>${p.est ? ' · estimate' : ''}</div>` + grades.filter((g) => p[g]).map((g) =>
          `<div><span class="sw" style="background:var(--${g === 'E10' ? 'green' : 'chart-diesel'})"></span>${SERIES[g].name}: <b>${p1(p[g])}p</b></div>`).join('');
      }
      guide.setAttribute('x1', gx); guide.setAttribute('x2', gx); guide.setAttribute('visibility', 'visible');
      tip.innerHTML = html;
      tip.classList.remove('hidden');
      const left = Math.min(Math.max((gx / W) * r.width, 90), r.width - 90);
      tip.style.left = `${left}px`; tip.style.top = `${pad.t + 4}px`;
    };
    const hide = () => { tip.classList.add('hidden'); guide.setAttribute('visibility', 'hidden'); };
    svg.addEventListener('pointermove', (e) => show(e.clientX));
    svg.addEventListener('pointerdown', (e) => show(e.clientX));
    svg.addEventListener('pointerleave', hide);
  }

  // Draw into `box` and redraw when it resizes. Call again with new options to update.
  function chart(box, opts) {
    box._opts = opts;
    if (!box._ro && 'ResizeObserver' in window) {
      let w = 0;
      box._ro = new ResizeObserver(() => { if (box.clientWidth !== w) { w = box.clientWidth; draw(box, box._opts); } });
      box._ro.observe(box);
    }
    draw(box, opts);
  }

  window.TripTrends = { chart };
})();
