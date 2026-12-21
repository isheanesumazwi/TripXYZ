(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const CONFIG = { apiBase: '', ...(window.TRIPXYZ_CONFIG || {}) };
  const LITRES_PER_GALLON = 4.54609;
  const METERS_PER_MILE = 1609.344;
  const ROUTE_SEARCH_MILES = 5;

  const DEFAULTS = {
    petrol: { efficiency: 45, price: 170.9 },
    diesel: { efficiency: 52, price: 198.9 },
    electric: { efficiency: 3.5, price: 28 },
  };
  const GRADES = { petrol: ['E10', 'E5'], diesel: ['B7', 'SDV'] };
  const GRADE_NAMES = { E10: 'Unleaded (E10)', E5: 'Super unleaded (E5)', B7: 'Diesel (B7)', SDV: 'Super diesel' };
  const HERO = {
    data: ['Fuel prices<br /><span class="accent">over time</span>', 'Typical UK pump prices since November, where they are likely to go next, the news behind them, and every tax, toll and charge in a trip.'],
    trip: ['How much will<br /><span class="accent">the drive cost?</span>', "Enter your reg, pick where you're going, and get the distance and fuel cost in seconds."],
    near: ['Where is fuel<br /><span class="accent">cheapest near you?</span>', 'Pick a town, postcode or your location to see live pump prices around it.'],
  };

  const saved = JSON.parse(localStorage.getItem('tripxyz') || '{}');
  const state = {
    // The page always opens on Trip cost, whichever mode was used last time.
    mode: 'trip',
    trip: saved.trip || 'single',
    fuel: saved.fuel || 'petrol',
    fuels: { ...structuredClone(DEFAULTS), ...(saved.fuels || {}) },
    mileage: saved.mileage || null,
    people: 1,
    stops: [{ id: 1, place: null, text: '' }, { id: 2, place: null, text: '' }],
    nearPlace: null,
    route: null,
    routeStations: [],
    near: null,
    nearFuel: saved.nearFuel || 'petrol',
    radius: saved.radius || 3,
    detour: saved.detour || 1,
    showPrices: saved.showPrices ?? true,
    tescoOnly: false,
    sortPrice: true,
    priceSource: null,
    where: 'all',
    prices: { loaded: false, updatedAt: null, index: null, count: 0, averages: null },
    chargers: { loaded: false, updatedAt: null, index: null, count: 0 },
    routeChargers: [],
    speeds: new Set(saved.speeds || ['slow', 'fast', 'rapid', 'ultra']),
    // Tank (litres) or battery (kWh) size per fuel, and how full it is now (a fraction, or null).
    tank: { petrol: 50, diesel: 55, electric: 60, ...(saved.tank || {}) },
    level: null,
    // Year and fuel from the registration lookup, used to judge ULEZ and clean air zone charges.
    vehicle: saved.vehicle || null,
    charges: [],
    chargeChoice: {},
    showCharges: saved.showCharges ?? true,
    trendFuel: 'both',
  };
  // The page stacks into one column on portrait and narrow screens (see styles.css).
  const wideLayout = matchMedia('(min-width: 1000px) and (min-aspect-ratio: 1/1)');
  const stacked = () => !wideLayout.matches;
  // A price picked from a station or the route figures belongs to that trip, so only a
  // price the user typed is kept between visits.
  for (const f of Object.values(state.fuels)) if (f.priceNote) { delete f.userPrice; delete f.priceNote; }
  const persist = () => localStorage.setItem('tripxyz', JSON.stringify({
    trip: state.trip, fuel: state.fuel, fuels: state.fuels, mileage: state.mileage,
    nearFuel: state.nearFuel, radius: state.radius, detour: state.detour, showPrices: state.showPrices,
    speeds: [...state.speeds], tank: state.tank, vehicle: state.vehicle, showCharges: state.showCharges,
  }));

  // ---------------------------------------------------------------- helpers
  const gbp = (n) => n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
  const fmt = (n, d = 0) => n.toLocaleString('en-GB', { maximumFractionDigits: d, minimumFractionDigits: d });
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function getJson(url, options) {
    const r = await fetch(url, options);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: r.status, code: data.code });
    return data;
  }
  function duration(sec) {
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m} min`;
  }
  function ago(iso) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return '';
    const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (mins < 60) return `${mins} min ago`;
    if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
    return `${Math.round(mins / 1440)} days ago`;
  }

  // ---------------------------------------------------------------- external services
  const services = {
    async places(q) {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en&lat=53.5&lon=-2.0`;
      const data = await getJson(url);
      return (data.features || []).map((f) => {
        const p = f.properties;
        const label = p.name || [p.housenumber, p.street].filter(Boolean).join(' ') || p.postcode || p.city;
        const detail = [p.street && p.name ? p.street : null, p.city || p.town || p.county, p.postcode, p.country]
          .filter((x, i, a) => x && x !== label && a.indexOf(x) === i).join(', ');
        return { label, detail, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
      });
    },
    async route(points) {
      const coords = points.map((p) => `${p.lon},${p.lat}`).join(';');
      const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=true`;
      const data = await getJson(url).catch(() => { throw new Error('Routing service is unavailable right now.'); });
      if (data.code !== 'Ok' || !data.routes?.length) throw new Error('No driving route found between those places.');
      const best = data.routes[0];
      return {
        meters: best.distance, seconds: best.duration, geometry: best.geometry,
        legs: best.legs.map((l) => ({ meters: l.distance, seconds: l.duration })),
        // Road names and numbers in driving order, to spot toll bridges, tunnels and roads.
        steps: best.legs.flatMap((l) => (l.steps || []).map((st) => ({
          name: st.name || '', ref: st.ref || '',
          toll: (st.intersections || []).some((x) => (x.classes || []).includes('toll')),
        }))),
      };
    },
    vehicle: (reg) => getJson(`${CONFIG.apiBase}api/vehicle?reg=${encodeURIComponent(reg)}`),
    config: () => getJson(`${CONFIG.apiBase}api/config`),
    stations: () => getJson('data/stations.json'),
    history: () => getJson('data/history.json'),
    market: () => getJson('data/market.json'),
    chargers: () => getJson('data/chargers.json'),
  };

  // ---------------------------------------------------------------- segmented controls
  function segmented(el, value, onChange) {
    const btns = $$('button', el), thumb = $('.seg-thumb', el);
    const set = (v, fire) => {
      const i = Math.max(0, btns.findIndex((b) => b.dataset.value === String(v)));
      btns.forEach((b, j) => b.setAttribute('aria-checked', String(j === i)));
      thumb.style.width = `calc((100% - 6px) / ${btns.length})`;
      thumb.style.transform = `translateX(${i * 100}%)`;
      if (fire) onChange(btns[i].dataset.value);
    };
    btns.forEach((b) => b.addEventListener('click', () => set(b.dataset.value, true)));
    set(value, false);
    return { set };
  }

  const tripSeg = segmented($('#tripType'), state.trip, (v) => {
    state.trip = v; persist();
    if (state.route) tripForm.requestSubmit(); else render();
  });
  const fuelSeg = segmented($('#fuelType'), state.fuel, (v) => {
    state.fuel = v; persist(); syncFuelInputs(); renderMileageHint();
    if (v === 'electric') loadChargers();
    if (state.route) { updateCharges(); autoPriceIfFree(); refreshStations(); }
    render();
  });
  segmented($('#detour'), state.detour, (v) => {
    state.detour = Number(v); persist();
    autoPriceIfFree(); renderDetourHelp();
    refreshStations(); render();
  });
  segmented($('#where'), state.where, (v) => {
    state.where = v;
    autoPriceIfFree();
    refreshStations(); render();
  });

  // ---------------------------------------------------------------- mileage
  // No loss for the first 20k miles, then about 1% per 10k miles, capped at 15%.
  // Electric cars lose range more slowly, so they get half the penalty.
  // Only an economy estimated from the registration is reduced: a figure the user
  // typed is taken to be their real-world economy and used exactly as entered.
  function wearPenalty(fuel = state.fuel) {
    const m = Number(state.mileage);
    if (!state.fuels[fuel].estimated || !m || m <= 20000) return 0;
    const p = Math.min(0.15, ((m - 20000) / 10000) * 0.01);
    return fuel === 'electric' ? p / 2 : p;
  }
  const round1 = (n) => Math.round(n * 10) / 10;
  const effectiveEfficiency = (fuel = state.fuel) => {
    const f = state.fuels[fuel];
    return f.estimated ? round1(f.base * (1 - wearPenalty(fuel))) : f.efficiency;
  };
  const effUnit = () => (state.fuel === 'electric' ? 'mi/kWh' : 'mpg');

  const mileageInput = $('#mileage'), mileageHint = $('#mileageHint');
  if (state.mileage) mileageInput.value = state.mileage;
  function renderMileageHint(prefix = '') {
    const pen = wearPenalty(), f = state.fuels[state.fuel];
    mileageHint.className = 'hint';
    let text = '';
    if (pen) text = `Estimated economy of ${fmt(f.base, 1)} ${effUnit()} reduced ${fmt(pen * 100, 1)}% for mileage, so <b>${fmt(effectiveEfficiency(), 1)} ${effUnit()}</b> is used below. If you know your car's real-world economy, type it in and it will be used exactly as entered.`;
    else if (state.mileage && f.estimated) text = 'Low mileage, so the estimated economy needs no adjustment.';
    else if (state.mileage) text = 'Your own economy figure is used exactly as entered. Mileage only adjusts an economy estimated from your reg.';
    mileageHint.innerHTML = prefix + text;
  }
  mileageInput.addEventListener('input', () => {
    const m = parseInt(mileageInput.value, 10);
    state.mileage = m > 0 ? m : null;
    persist(); syncFuelInputs(); renderMileageHint(); render();
  });

  // ---------------------------------------------------------------- fuel inputs
  const effInput = $('#efficiency'), priceInput = $('#price'), tankInput = $('#tankSize');
  function syncTank() {
    const ev = state.fuel === 'electric';
    $('#tankLabel').textContent = ev ? 'Battery size' : 'Tank size';
    $('#tankUnit').textContent = ev ? 'kWh' : 'litres';
    $('#levelLabel').textContent = ev ? 'Charge now' : 'In the tank now';
    tankInput.value = state.tank[state.fuel];
  }
  tankInput.addEventListener('input', () => {
    const t = parseFloat(tankInput.value);
    if (t >= 5 && t <= 200) { state.tank[state.fuel] = t; persist(); planChanged(); }
  });
  segmented($('#tankLevel'), '', (v) => { state.level = v ? Number(v) : null; planChanged(); });
  // The tank level and size change the fuel plan, the fill-up amounts and the map pin.
  function planChanged() {
    $('#tankHint').classList.toggle('hidden', state.level != null);
    if (!state.route) return;
    renderStops(); render();
    if (map) drawStations();
  }
  function syncFuelInputs() {
    const f = state.fuels[state.fuel], ev = state.fuel === 'electric';
    $('#effLabel').textContent = ev ? 'Efficiency' : 'Fuel economy';
    $('#effUnit').textContent = effUnit();
    $('#priceLabel').textContent = ev ? 'Price per kWh' : 'Price per litre';
    effInput.step = '0.1';
    effInput.value = effectiveEfficiency();
    priceInput.value = f.price;
    syncTank();
  }
  // Typing an economy figure replaces the estimate, so no mileage adjustment applies to it.
  effInput.addEventListener('input', () => {
    const e = parseFloat(effInput.value), f = state.fuels[state.fuel];
    if (e > 0) { f.efficiency = e; delete f.estimated; delete f.base; }
    persist(); renderMileageHint(); render();
  });
  // A typed price is the user's choice: it stays until they pick another one.
  priceInput.addEventListener('input', () => {
    const p = parseFloat(priceInput.value), f = state.fuels[state.fuel];
    if (p > 0) f.price = p;
    delete f.livePriceDefault; delete f.priceNote;
    f.userPrice = true; state.priceSource = null;
    persist(); renderPriceHint(); render();
  });
  syncFuelInputs();
  renderMileageHint();

  $$('.people .stepper button').forEach((b) => b.addEventListener('click', () => {
    state.people = Math.min(9, Math.max(1, state.people + Number(b.dataset.step)));
    $('#people').textContent = state.people;
    render();
  }));

  // ---------------------------------------------------------------- vehicle lookup
  const regInput = $('#reg'), lookupBtn = $('#lookupBtn'), vMsg = $('#vehicleMsg'), vCard = $('#vehicleCard');
  const carIcon = '<svg viewBox="0 0 24 24"><path d="M5 17h14M3 13l2-6a2 2 0 0 1 1.9-1.4h10.2A2 2 0 0 1 19 7l2 6v4a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H6v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><circle cx="7.5" cy="13.5" r="1"/><circle cx="16.5" cy="13.5" r="1"/></svg>';
  let vehicleLookup = true;

  regInput.addEventListener('input', () => { regInput.value = regInput.value.toUpperCase().replace(/[^A-Z0-9 ]/g, ''); });
  regInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lookup(); } });
  lookupBtn.addEventListener('click', lookup);

  const showVehicleMessage = (text, warn) => { vMsg.className = warn ? 'hint warn' : 'hint'; vMsg.textContent = text; };

  async function lookup() {
    const reg = regInput.value.replace(/\s/g, '');
    if (!reg) { showVehicleMessage('Enter a registration first.', true); regInput.focus(); return; }
    if (!vehicleLookup) { showVehicleMessage('Registration lookup needs the TripXYZ server. Choose your fuel and economy below.', true); return; }
    lookupBtn.disabled = true; lookupBtn.textContent = '…';
    vMsg.textContent = ''; vCard.classList.add('hidden');
    try {
      const v = await services.vehicle(reg);
      const kind = v.efficiency.kind;
      state.fuel = kind;
      const estimate = kind === 'electric' ? v.efficiency.milesPerKwh : v.efficiency.mpg;
      Object.assign(state.fuels[kind], { base: estimate, efficiency: estimate, estimated: true });
      if (v.mileage) state.mileage = v.mileage;
      state.vehicle = { year: Number(v.year) || null, fuel: kind };
      fuelSeg.set(kind, false); syncFuelInputs(); persist();
      if (state.route) { updateCharges(); autoPriceIfFree(); refreshStations(); }

      const title = [v.year, v.make, v.model].filter(Boolean).join(' ');
      const meta = [v.colour, v.fuelType && v.fuelType.toLowerCase(), v.engineCapacity && `${v.engineCapacity} cc`].filter(Boolean).join(' · ');
      vCard.innerHTML = `<div class="v-icon">${carIcon}</div><div><div class="v-title">${escapeHtml(title || v.registration)}</div><div class="v-meta">${escapeHtml(meta)}</div></div>`;
      vCard.classList.remove('hidden');
      showVehicleMessage(`Economy ${v.efficiency.source}. You can adjust it below.`);

      if (v.mileage) {
        mileageInput.value = v.mileage;
        const when = new Date(v.motMileageDate).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
        const projected = v.mileage !== Math.round(v.motMileage / 100) * 100;
        renderMileageHint(`Last MOT (${when}): ${fmt(v.motMileage)} miles${projected ? `, so about ${fmt(v.mileage)} today` : ''}. `);
      } else {
        renderMileageHint();
      }
      render();
    } catch (e) {
      showVehicleMessage(e.status === 404 && !e.code ? 'Registration lookup needs the TripXYZ server.' : e.message, true);
    } finally {
      lookupBtn.disabled = false; lookupBtn.textContent = 'Find';
    }
  }

  // ---------------------------------------------------------------- place search
  function autocomplete(input, holder, key) {
    const list = input.parentElement.querySelector('.suggest');
    let items = [], active = -1, seq = 0;
    const close = () => { list.classList.remove('open'); active = -1; };
    const choose = (i) => {
      const it = items[i];
      if (!it) return;
      holder[key] = it;
      input.value = it.detail ? `${it.label}, ${it.detail.split(',')[0]}` : it.label;
      if ('text' in holder) holder.text = input.value;
      close();
    };
    const paint = () => {
      list.innerHTML = items.map((it, i) =>
        `<li role="option" aria-selected="${i === active}" data-i="${i}"><div class="s-main">${escapeHtml(it.label)}</div><div class="s-sub">${escapeHtml(it.detail)}</div></li>`).join('');
      list.classList.toggle('open', items.length > 0);
    };
    const search = debounce(async (q) => {
      const my = ++seq;
      try {
        const results = await services.places(q);
        if (my !== seq || document.activeElement !== input) return;
        items = results; active = -1; paint();
      } catch { /* transient search errors are ignored */ }
    }, 250);

    input.addEventListener('input', () => {
      holder[key] = null;
      if ('text' in holder) holder.text = input.value;
      const q = input.value.trim();
      if (q.length < 2) { items = []; close(); return; }
      search(q);
    });
    input.addEventListener('keydown', (e) => {
      if (!list.classList.contains('open')) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape') close();
    });
    list.addEventListener('mousedown', (e) => {
      const li = e.target.closest('li');
      if (!li) return;
      e.preventDefault(); choose(Number(li.dataset.i));
    });
    input.addEventListener('blur', () => setTimeout(close, 120));
  }
  autocomplete($('#nearPlace'), state, 'nearPlace');

  async function resolve(holder, key, input, emptyMessage) {
    if (holder[key]) return holder[key];
    const q = input.value.trim();
    if (!q) throw new Error(emptyMessage);
    const results = await services.places(q);
    if (!results.length) throw new Error(`Couldn't find “${q}”.`);
    holder[key] = results[0];
    return results[0];
  }

  function useMyLocation(button, holder, key, input, onDone, onError) {
    if (!navigator.geolocation) return onError('Location is not available in this browser.');
    button.classList.add('locating');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        button.classList.remove('locating');
        holder[key] = { label: 'My location', detail: '', lat: pos.coords.latitude, lon: pos.coords.longitude };
        input.value = 'My location';
        if ('text' in holder) holder.text = input.value;
        onDone?.();
      },
      () => { button.classList.remove('locating'); onError('Could not get your location. Check browser permissions.'); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // ---------------------------------------------------------------- stops
  const MAX_STOPS = 10;
  const letter = (i) => String.fromCharCode(65 + i);
  const stopsEditor = $('#stopsEditor'), addStopBtn = $('#addStopBtn');
  let nextStopId = 3;

  const icons = {
    locate: '<svg viewBox="0 0 24 24"><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2" class="fill"/></svg>',
    up: '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>',
    remove: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    reverse: '<svg viewBox="0 0 24 24"><path d="M7 4v16M7 4 3 8m4-4 4 4M17 20V4m0 16-4-4m4 4 4-4"/></svg>',
  };

  function placeholderFor(i, n) {
    if (i === 0) return 'Starting point';
    if (i === n - 1) return 'Destination';
    return `Stop ${letter(i)}`;
  }

  function renderStopInputs(focusId) {
    const n = state.stops.length;
    stopsEditor.innerHTML = state.stops.map((stop, i) => `
      <div class="stop-row ${i === 0 ? 'first' : ''} ${i === n - 1 ? 'last' : ''}" data-id="${stop.id}">
        <span class="stop-badge" aria-hidden="true">${letter(i)}</span>
        <div class="field ac">
          <input placeholder="${placeholderFor(i, n)}" aria-label="${placeholderFor(i, n)}" value="${escapeHtml(stop.text)}" />
          ${i === 0 ? `<button type="button" class="icon-btn" data-action="locate" title="Use my location" aria-label="Use my location">${icons.locate}</button>` : ''}
          <ul class="suggest" role="listbox"></ul>
        </div>
        <div class="stop-actions">
          ${i > 0 ? `<button type="button" class="icon-btn" data-action="up" title="Move up" aria-label="Move stop ${letter(i)} up">${icons.up}</button>` : '<span class="icon-spacer"></span>'}
          ${n > 2 ? `<button type="button" class="icon-btn" data-action="remove" title="Remove stop" aria-label="Remove stop ${letter(i)}">${icons.remove}</button>`
            : i === 0 ? `<button type="button" class="icon-btn" data-action="reverse" title="Reverse route" aria-label="Reverse route">${icons.reverse}</button>` : '<span class="icon-spacer"></span>'}
        </div>
      </div>`).join('');

    $$('.stop-row', stopsEditor).forEach((row, i) => {
      const input = $('input', row);
      autocomplete(input, state.stops[i], 'place');
      if (Number(row.dataset.id) === focusId) input.focus();
    });
    addStopBtn.classList.toggle('hidden', n >= MAX_STOPS);
  }

  stopsEditor.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const row = btn.closest('.stop-row');
    const i = state.stops.findIndex((s) => s.id === Number(row.dataset.id));
    const action = btn.dataset.action;
    if (action === 'locate') {
      return useMyLocation(btn, state.stops[i], 'place', $('input', row), null, showError);
    }
    if (action === 'up' && i > 0) [state.stops[i - 1], state.stops[i]] = [state.stops[i], state.stops[i - 1]];
    if (action === 'remove' && state.stops.length > 2) state.stops.splice(i, 1);
    if (action === 'reverse') state.stops.reverse();
    renderStopInputs();
  });

  addStopBtn.addEventListener('click', () => {
    if (state.stops.length >= MAX_STOPS) return;
    const stop = { id: nextStopId++, place: null, text: '' };
    state.stops.push(stop);
    renderStopInputs(stop.id);
  });

  renderStopInputs();

  // ---------------------------------------------------------------- live prices
  async function loadPrices() {
    try {
      const data = await services.stations();
      const stations = TripGeo.decode(data);
      state.prices = {
        loaded: true, updatedAt: data.updatedAt, count: stations.length,
        index: TripGeo.createIndex(stations), averages: TripGeo.medians(stations),
      };
      if (state.route) state.routeStations = state.prices.index.alongRoute(state.route.geometry.coordinates, ROUTE_SEARCH_MILES);
      applyLiveDefaults();
    } catch {
      state.prices.loaded = false;
    }
    refreshStations();
    if (state.route) { if (GRADES[state.fuel] && !userPrice()) applyAutoPrice(); render(); }
  }

  // The charger file is large, so it is only downloaded once someone looks for EV charging.
  let chargersPromise = null;
  function loadChargers() {
    chargersPromise ??= (async () => {
      try {
        const data = await services.chargers();
        const chargers = TripGeo.decodeChargers(data);
        const index = TripGeo.createIndex(chargers);
        state.chargers = { loaded: true, updatedAt: data.updatedAt, count: chargers.length, index };
        if (state.route) state.routeChargers = index.alongRoute(state.route.geometry.coordinates, ROUTE_SEARCH_MILES);
        if (state.near) state.near.chargers = index.near(state.near.place.lat, state.near.place.lon, state.radius);
      } catch {
        state.chargers.loaded = false;
        chargersPromise = null;
      }
      refreshStations();
    })();
    return chargersPromise;
  }

  function applyLiveDefaults() {
    const avg = state.prices.averages;
    if (!avg) return;
    const builtIn = { petrol: [135.9, DEFAULTS.petrol.price], diesel: [141.9, DEFAULTS.diesel.price] };
    for (const [fuel, grade] of [['petrol', 'E10'], ['diesel', 'B7']]) {
      const f = state.fuels[fuel];
      if (avg[grade] && !f.userPrice && (builtIn[fuel].includes(f.price) || f.livePriceDefault)) {
        f.price = avg[grade];
        f.livePriceDefault = true;
      }
    }
    if (!state.priceSource) syncFuelInputs();
    persist();
  }

  const curFuel = () => (state.mode === 'near' ? state.nearFuel : state.fuel);
  const isEV = () => curFuel() === 'electric';
  const curStations = () => {
    if (state.mode === 'near') return isEV() ? state.near?.chargers || [] : state.near?.stations || [];
    return isEV() ? state.routeChargers : state.routeStations;
  };
  const limit = () => (state.mode === 'near' ? state.radius : state.detour);
  const dataset = () => (isEV() ? state.chargers : state.prices);

  // For fuel stations: the price of the selected grade. For chargers: the price per kWh, if published.
  function priceAt(s) {
    if (s.kind === 'charger') return { grade: `${s.maxKw ?? '?'} kW`, p: s.price ?? null };
    for (const g of GRADES[curFuel()] || []) if (s.prices[g]) return { grade: g, p: s.prices[g] };
    return null;
  }
  // Stations reached on the way are split by where they sit on the trip, because many
  // people fill up near home before setting off. The "near" circle shrinks on short trips.
  const WHERE_LABEL = { all: 'on your route', start: 'near the start', along: 'on the way', end: 'near your destination' };
  function zoneRadius() {
    const r = state.route;
    const legs = r.roundTrip ? r.legs.slice(0, -1) : r.legs;
    const oneWay = legs.reduce((n, l) => n + l.meters, 0) / METERS_PER_MILE;
    return Math.min(5, Math.max(1, oneWay / 4));
  }
  function zoneOf(s) {
    if (s.zone) return s.zone;
    const pts = state.route.points, a = pts[0], b = pts[pts.length - 1], radius = zoneRadius();
    const toStart = TripGeo.miles(a.lat, a.lon, s.lat, s.lon), toEnd = TripGeo.miles(b.lat, b.lon, s.lat, s.lon);
    s.zone = Math.min(toStart, toEnd) > radius ? 'along' : toStart <= toEnd ? 'start' : 'end';
    return s.zone;
  }

  function visibleStations() {
    let list;
    if (isEV()) list = curStations().filter((s) => s.off <= limit() && state.speeds.has(s.speed));
    else if (!GRADES[curFuel()]) return [];
    else list = curStations().filter((s) => s.off <= limit() && priceAt(s));
    if (state.mode === 'trip' && state.route && state.where !== 'all') list = list.filter((s) => zoneOf(s) === state.where);
    return list;
  }

  // A station's timestamp is when its price last changed. Retailers must report a change
  // within 30 minutes, so an old timestamp usually means the price hasn't moved. Prices
  // unchanged for over a week are labelled, and those unchanged for over a month are
  // greyed out and left out of the cheapest pick and the route figures, unless nothing
  // else is in range.
  const OLD_DAYS = 7, STALE_DAYS = 30;
  function ageDays(s) {
    if (s.kind === 'charger') return null;
    const t = Date.parse(s.updated || '');
    return Number.isFinite(t) ? Math.max(0, (Date.now() - t) / 864e5) : null;
  }
  const isStale = (s) => ageDays(s) > STALE_DAYS;
  const isOld = (s) => ageDays(s) > OLD_DAYS;
  function ageLabel(s) {
    const d = ageDays(s);
    if (d == null || d <= OLD_DAYS) return '';
    return `unchanged for ${d < 14 ? `${Math.round(d)} days` : d < 60 ? `${Math.round(d / 7)} wk` : `${Math.round(d / 30)} mo`}`;
  }
  const freshFirst = (list) => { const fresh = list.filter((s) => !isStale(s)); return fresh.length ? fresh : list; };

  // Tesla-only sites are left out of "cheapest" because most EVs cannot use them.
  const priced = (list) => list.filter((s) => priceAt(s)?.p != null && !(s.kind === 'charger' && /tesla[- ]only/i.test(s.operator || '')));
  const cheapest = (list) => freshFirst(priced(list)).reduce((best, s) => (!best || priceAt(s).p < priceAt(best).p ? s : best), null);
  const fastest = (list) => list.reduce((best, s) => (!best || (s.maxKw || 0) > (best.maxKw || 0) ? s : best), null);
  const SPEED_LABEL = Object.fromEntries(TripGeo.SPEEDS.map((s) => [s.id, s.label]));

  // Straight-line distance off the route, as a rough extra driving time there and back:
  // roads add about a third to the distance, at about 22 mph on local roads.
  const detourMinutes = (off) => Math.max(1, Math.round((off * 2 * 1.3) / 22 * 60));
  const detourMiles = (off) => off * 2 * 1.3;

  // Litres (or kWh) used per mile at the economy in use.
  const unitsPerMile = (fuel = state.fuel) => (fuel === 'electric' ? 1 : LITRES_PER_GALLON) / effectiveEfficiency(fuel);
  const tankSize = () => Number(state.tank[state.fuel]) || DEFAULT_TANK[state.fuel];
  const DEFAULT_TANK = { petrol: 50, diesel: 55, electric: 60 };

  // ---------------------------------------------------------------- fuel plan
  // From how full the tank is, work out where it gets low (15% left, or 20% charge for an
  // EV) and pick a station before then: the cheapest within the last 50 miles before it,
  // within the max detour. After each stop the tank is full (an EV charges to 80%), so long
  // trips can need more than one stop.
  const PLAN_WINDOW = 50;
  function fuelPlan() {
    const r = state.route;
    if (!r || state.level == null || state.mode !== 'trip') return null;
    const ev = state.fuel === 'electric', tank = tankSize(), per = unitsPerMile();
    if (!(tank > 0) || !(per > 0)) return null;
    const total = r.meters / METERS_PER_MILE;
    const reserve = tank * (ev ? 0.2 : 0.15), fillTo = ev ? tank * 0.8 : tank;
    const pool = ev
      ? state.routeChargers.filter((s) => s.off <= state.detour && (s.speed === 'rapid' || s.speed === 'ultra') && !/tesla[- ]only/i.test(s.operator || ''))
      : state.routeStations.filter((s) => s.off <= state.detour && priceAt(s)?.p != null);
    const loaded = ev ? state.chargers.loaded : state.prices.loaded;

    let fuel = tank * state.level, pos = 0, firstLow = null;
    const stops = [];
    for (let k = 0; k < 8; k++) {
      const low = pos + (fuel - reserve) / per;
      if (low >= total) return { ev, tank, total, stops, firstLow, arrive: fuel - (total - pos) * per, per, loaded };
      if (firstLow == null) firstLow = Math.max(0, low);
      const from = Math.max(pos + (stops.length ? 1 : 0), low - PLAN_WINDOW), to = Math.max(low, pos + 10);
      const window = pool.filter((s) => s.along > from && s.along <= to);
      // Prefer the cheapest in the window. Failing that, the last station before reserve.
      let pick = ev
        ? cheapest(window.filter((s) => s.price > 0)) || window.reduce((b, s) => (!b || s.along > b.along ? s : b), null)
        : cheapest(window);
      if (!pick) {
        const empty = pos + fuel / per;
        pick = pool.filter((s) => s.along > pos && s.along <= empty).reduce((b, s) => (!b || s.along > b.along ? s : b), null);
      }
      if (!pick) return { ev, tank, total, stops, firstLow, missing: Math.max(pos, low), per, loaded };
      const at = fuel - (pick.along - pos) * per;
      stops.push({ s: pick, at: pick.along, left: at, fill: Math.max(0, fillTo - at) });
      fuel = fillTo; pos = pick.along;
    }
    return { ev, tank, total, stops, firstLow, per, loaded };
  }
  const plannedIds = () => new Set((fuelPlan()?.stops || []).map((x) => x.s.id));

  // The point on the route a given number of miles from the start, for the map pin.
  function pointAtMile(coords, mile) {
    let along = 0;
    for (let k = 1; k < coords.length; k++) {
      const [plon, plat] = coords[k - 1], [lon, lat] = coords[k];
      const seg = TripGeo.miles(plat, plon, lat, lon);
      if (along + seg >= mile) { const f = seg ? (mile - along) / seg : 0; return { lat: plat + (lat - plat) * f, lon: plon + (lon - plon) * f }; }
      along += seg;
    }
    const [lon, lat] = coords[coords.length - 1];
    return { lat, lon };
  }

  // ---------------------------------------------------------------- is the detour worth it?
  // Compare each station with the cheapest one right on the route (within 0.3 mi), for the
  // amount you'd put in there, less the fuel used driving the detour there and back.
  // Without a tank level, assume a typical fill of three quarters of the tank.
  const ON_ROUTE = 0.3;
  function fillAt(s) {
    const tank = tankSize();
    if (state.level == null || s.along == null) return { units: tank * 0.75, assumed: true };
    const left = tank * state.level - s.along * unitsPerMile();
    return { units: left <= 0 ? tank : Math.min(tank, tank - left), assumed: false };
  }
  function valueBasis(list) {
    if (state.mode !== 'trip' || !state.route || isEV()) return null;
    const pool = freshFirst(priced(list));
    if (pool.length < 2) return null;
    const ref = cheapest(pool.filter((s) => s.off <= ON_ROUTE));
    let price = ref ? priceAt(ref).p : null;
    if (!ref) {
      const v = pool.map((s) => priceAt(s).p).sort((a, b) => a - b);
      price = v[Math.floor(v.length / 2)];
    }
    const per = unitsPerMile();
    // Pounds better off than filling at the reference price (negative means worse off).
    const net = (s) => {
      const p = priceAt(s).p, { units } = fillAt(s);
      return ((price - p) * units - detourMiles(s.off) * per * p) / 100;
    };
    const best = pool.reduce((b, s) => (!b || net(s) > net(b) ? s : b), null);
    return { ref, price, net, best };
  }
  function valueText(s, basis) {
    if (!basis || isStale(s)) return '';
    if (s === basis.ref) return '<span class="s-value">Cheapest right on your route</span>';
    const n = basis.net(s);
    if (n >= 0.25) return `<span class="s-value good">Saves ${gbp(n)}${s.off > ON_ROUTE ? ' after the detour' : ''}</span>`;
    if (n <= -0.25) return `<span class="s-value bad">${gbp(-n)} worse${s.off > ON_ROUTE ? ' after the detour' : ''}</span>`;
    return '<span class="s-value">About the same</span>';
  }

  // Until the user chooses a price, use the cheapest station in range.
  const userPrice = () => Boolean(state.fuels[state.fuel].userPrice);
  function autoPriceIfFree() { if (state.route && !userPrice()) applyAutoPrice(); else renderPriceHint(); }

  function applyAutoPrice() {
    if (!GRADES[state.fuel]) return renderPriceHint();
    const pick = cheapest(visibleStations());
    state.priceSource = pick;
    if (pick) {
      const f = state.fuels[state.fuel];
      delete f.userPrice; delete f.priceNote;
      f.price = priceAt(pick).p;
      priceInput.value = f.price;
      persist();
    }
    renderPriceHint();
  }

  function usePrice(price, note, fuel = state.fuel) {
    const f = state.fuels[fuel];
    f.price = price;
    f.userPrice = true;
    f.priceNote = note;
    delete f.livePriceDefault;
    if (fuel === state.fuel) priceInput.value = price;
    state.priceSource = null;
    persist();
  }
  const stationNote = (s) => `${s.name}${s.postcode ? `, ${s.postcode}` : ''}`;

  function setPriceFrom(s) {
    const pr = priceAt(s);
    if (!pr || pr.p == null) return;
    usePrice(pr.p, stationNote(s));
    renderPriceHint();
    render();
  }

  const priceHint = $('#priceHint'), priceStats = $('#priceStats');
  function showPriceHint(html, withReset) {
    priceHint.className = 'hint price-hint';
    priceHint.innerHTML = html + (withReset ? ` <button type="button" class="link-btn" data-action="use-cheapest">Use cheapest ${WHERE_LABEL[state.where]}</button>` : '');
  }
  priceHint.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="use-cheapest"]')) { applyAutoPrice(); refreshStations(); render(); }
    if (e.target.closest('[data-action="use-charger"]')) { const c = journeyCharger(); if (c) setPriceFrom(c); }
  });

  // A long trip is charged at rapid or ultra-rapid chargers, so suggest the cheapest paid one.
  // "Free" listings are skipped: they are often out of date or for customers only.
  function journeyCharger() {
    const paid = visibleStations().filter((s) => s.price > 0);
    return cheapest(paid.filter((s) => s.speed === 'rapid' || s.speed === 'ultra')) || cheapest(paid);
  }

  // Lowest, median and highest price in range, so the user can choose their own basis.
  function routePrices() {
    const list = isEV() ? priced(visibleStations()).filter((s) => s.price > 0) : freshFirst(priced(visibleStations()));
    const v = list.map((s) => priceAt(s).p).sort((a, b) => a - b);
    if (v.length < 2) return null;
    const mid = Math.floor(v.length / 2);
    const median = v.length % 2 ? v[mid] : round1((v[mid - 1] + v[mid]) / 2);
    return { count: v.length, values: [['Lowest', v[0]], ['Median', median], ['Highest', v[v.length - 1]]] };
  }

  function renderPriceStats() {
    const stats = state.mode === 'trip' && state.route ? routePrices() : null;
    priceStats.classList.toggle('hidden', !stats);
    if (!stats) { priceStats.innerHTML = ''; return; }
    const cur = state.fuels[state.fuel].price, unit = isEV() ? 'p/kWh' : 'p';
    priceStats.innerHTML = `<div class="ps-lbl">Prices ${WHERE_LABEL[state.where]} · ${stats.count} ${isEV() ? 'chargers' : 'stations'}</div>
      <div class="ps-row">${stats.values.map(([label, v]) => `<button type="button" class="ps ${v === cur ? 'on' : ''}" data-price="${v}" data-label="${label}">
        <span>${label}</span><b>${fmt(v, 1)}${unit}</b></button>`).join('')}</div>`;
  }
  priceStats.addEventListener('click', (e) => {
    const b = e.target.closest('button.ps');
    if (!b) return;
    usePrice(Number(b.dataset.price), `the ${b.dataset.label.toLowerCase()} price ${WHERE_LABEL[state.where]}`);
    renderPriceHint(); render();
  });

  function renderPriceHint() {
    renderPriceStats();
    if (!state.route) { priceHint.innerHTML = ''; return; }
    const f = state.fuels[state.fuel];
    const using = f.priceNote ? `<span class="tag live">LIVE</span> <span>Using <b>${escapeHtml(f.priceNote)}</b>.</span>` : '<span>Using your own price.</span>';
    if (state.fuel === 'electric') {
      const c = journeyCharger();
      if (!c) { priceHint.innerHTML = f.userPrice ? using : ''; return; }
      const kind = c.speed === 'rapid' || c.speed === 'ultra' ? 'rapid charger' : 'public charger';
      priceHint.className = 'hint price-hint';
      priceHint.innerHTML = (f.userPrice ? `${using} ` : '') + `<span>Cheapest ${kind} ${WHERE_LABEL[state.where]}: <b>${escapeHtml(c.name)}</b>, ${chargerPrice(c, true)}.</span>
        <button type="button" class="link-btn" data-action="use-charger">Use this price</button>`;
      return;
    }
    if (f.userPrice) return showPriceHint(using, visibleStations().length > 0);
    if (state.priceSource) {
      const s = state.priceSource, age = ageLabel(s);
      return showPriceHint(`<span class="tag live">LIVE</span> <span>Cheapest ${WHERE_LABEL[state.where]}: <b>${escapeHtml(stationNote(s))}</b>${age ? ` <span class="age">${age}</span>` : ''}</span>`);
    }
    if (!state.prices.loaded) return showPriceHint('<span>Live prices are unavailable right now.</span>');
    showPriceHint(`<span>No stations with live prices ${WHERE_LABEL[state.where]} within your detour. Try a wider detour.</span>`);
  }

  // ---------------------------------------------------------------- map
  // The map loads asynchronously (Google Maps or OpenStreetMap, see map.js), so every
  // drawing function checks for it and everything is redrawn once it is ready.
  let map = null, routeLayer = null, endpointMarkers = [], nearCircle = null, nearPin = null;
  const stationMarkers = new Map();

  function onMapClick(e) {
    const btn = e.target.closest('button.pp-btn');
    if (!btn) return;
    const s = curStations().find((x) => x.id === btn.dataset.id);
    if (!s) return;
    map.closePopup();
    if (state.mode === 'near') {
      const fuel = state.nearFuel, pr = priceAt(s);
      if (pr?.p == null) return;
      setMode('trip');
      state.fuel = fuel; fuelSeg.set(fuel, false); syncFuelInputs(); renderMileageHint();
      usePrice(pr.p, stationNote(s), fuel);
      renderPriceHint(); render();
    } else {
      setPriceFrom(s);
    }
  }

  // Great Britain and Northern Ireland, for the opening view.
  const UK_BOUNDS = { south: 49.9, west: -8.2, north: 58.7, east: 1.8 };
  function redrawMap(fit) {
    clearMap();
    const bounds = state.mode === 'trip' ? drawRoute() : drawNearArea();
    drawStations();
    drawChargeZones();
    if (fit) map.fitBounds(bounds || UK_BOUNDS, bounds ? (state.mode === 'trip' ? 36 : 24) : 8);
  }

  let usingFallback = false;
  // The map fills the space it is given, which changes with the window and layout.
  if ('ResizeObserver' in window) new ResizeObserver(() => map?.resize()).observe($('#map'));

  // ---------------------------------------------------------------- charge zones and tolls on the map
  const ZONE_COLOURS = { congestion: '#ff6b5a', ulez: '#ffd60a', birmingham: '#ff9f0a', bristol: '#ff9f0a' };
  let chargeLayers = [];
  function zonePrice(z) {
    if (z.warning) return '£60 fine if your car misses the standard';
    if (z.id === 'congestion') return '£18 a day (£13.50 for electric cars on Auto Pay)';
    return `${gbp(z.price({ fuel: state.fuel }))} a day, only if your car misses the standard`;
  }
  const zonePopup = (z) => `<div class="pp-title">${escapeHtml(z.name)}</div>
    <div class="pp-prices"><span>Charge</span><span class="sel">${escapeHtml(zonePrice(z))}</span></div>
    <div class="pp-addr">${escapeHtml(z.note({ fuel: state.fuel }))}</div>
    <div class="pp-meta">Outline is approximate.</div>
    <div class="pp-actions"><a class="pp-btn pp-dir" href="${z.url}" target="_blank" rel="noopener">Check or pay</a></div>`;
  const tollPopup = (t) => `<div class="pp-title">${escapeHtml(t.name)}</div>
    <div class="pp-prices"><span>Car</span><span class="sel">${t.about ? 'about ' : ''}${gbp(t.price)} each way</span></div>
    <div class="pp-addr">${escapeHtml(t.note)}</div>
    <div class="pp-actions"><a class="pp-btn pp-dir" href="${t.url}" target="_blank" rel="noopener">Check or pay</a></div>`;
  // Only the zones and tolls that matter right now: those on the planned route, or those
  // inside the area searched for prices.
  function relevantCharges() {
    const none = { zones: [], tolls: [] };
    if (!window.TripCharges) return none;
    if (state.mode === 'trip' && state.route) {
      const ids = new Set(state.charges.map((c) => c.id));
      return { zones: TripCharges.ZONES.filter((z) => ids.has(z.id)), tolls: TripCharges.TOLLS.filter((t) => ids.has(t.id)) };
    }
    if (state.mode === 'near' && state.near) {
      const { lat, lon } = state.near.place, r = state.radius;
      return {
        zones: TripCharges.ZONES.filter((z) => TripCharges.depth(lat, lon, z.shape) > -r),
        tolls: TripCharges.TOLLS.filter((t) => TripGeo.miles(lat, lon, t.at[0], t.at[1]) <= r + 1),
      };
    }
    return none;
  }
  function drawChargeZones() {
    chargeLayers.forEach((l) => l.remove());
    chargeLayers = [];
    const { zones, tolls } = relevantCharges();
    $('#chargesSwitch').classList.toggle('hidden', !zones.length && !tolls.length);
    if (!map || !state.showCharges) return;
    for (const z of zones) {
      const opts = { color: ZONE_COLOURS[z.id] || '#bf8cff', popup: () => zonePopup(z) };
      chargeLayers.push(z.shape.polygon
        ? map.addPolygon(z.shape.polygon, opts)
        : map.addZoneCircle(z.shape.lat, z.shape.lon, z.shape.radius * METERS_PER_MILE, opts));
    }
    for (const t of tolls) {
      chargeLayers.push(map.addMarker({
        lat: t.at[0], lon: t.at[1], zIndex: 1200, title: t.name,
        html: `<div class="toll-pin">£${t.price % 1 ? t.price.toFixed(2) : t.price}</div>`, popup: () => tollPopup(t),
      }));
    }
  }
  $('#showCharges').checked = state.showCharges;
  $('#showCharges').addEventListener('change', (e) => { state.showCharges = e.target.checked; persist(); drawChargeZones(); });
  $('#map').addEventListener('click', (e) => { if (map) onMapClick(e); });
  const currentTheme = () => document.documentElement.getAttribute('data-theme') || 'dark';

  async function initMap(useGoogle = !usingFallback) {
    const el = $('#map');
    map?.destroy();
    map = null;
    el.innerHTML = '';
    try {
      map = await TripMap.createMap(el, {
        ...CONFIG,
        theme: currentTheme(),
        googleMapsKey: useGoogle ? CONFIG.googleMapsKey : '',
        onFail: () => { if (!usingFallback) { usingFallback = true; map = null; initMap(false); } },
      });
    } catch {
      map = null;
      return;
    }
    $('.map-card').classList.toggle('google', map.kind === 'google');
    chargeLayers = [];
    drawChargeZones();
    let zoomedIn = null;
    map.onZoom(() => {
      const z = map.getZoom() >= 12;
      if (z !== zoomedIn && stationMarkers.size) drawStations();
      zoomedIn = z;
    });
    redrawMap(true);
  }

  function clearMap() {
    if (!map) return;
    routeLayer?.remove(); routeLayer = null;
    endpointMarkers.forEach((m) => m.remove()); endpointMarkers = [];
    nearCircle?.remove(); nearCircle = null;
    nearPin?.remove(); nearPin = null;
    clearStations();
  }

  function clearStations() {
    stationMarkers.forEach((m) => m.remove());
    stationMarkers.clear();
  }

  let drawnLow = null;
  const lowKey = (plan) => (plan?.firstLow != null ? plan.firstLow.toFixed(1) : null);
  function drawRoute() {
    if (!map || !state.route) return;
    const { geometry, points } = state.route;
    routeLayer = map.addRoute(geometry);
    endpointMarkers = points.map((p, i) => map.addMarker({
      lat: p.lat, lon: p.lon, size: 28, zIndex: 2000 + i, title: p.label,
      html: `<div class="stop-pin ${i === 0 ? 'first' : ''} ${i === points.length - 1 ? 'last' : ''}">${letter(i)}</div>`,
    }));
    const plan = fuelPlan();
    drawnLow = lowKey(plan);
    if (plan?.firstLow != null) {
      const p = pointAtMile(state.route.geometry.coordinates, plan.firstLow);
      endpointMarkers.push(map.addMarker({
        lat: p.lat, lon: p.lon, size: 26, zIndex: 1900,
        title: plan.ev ? 'Charge gets low around here' : 'Fuel gets low around here',
        html: `<div class="low-pin">${plan.ev ? '⚡' : '⛽'}</div>`,
      }));
    }
    return routeLayer.bounds;
  }

  function drawNearArea() {
    if (!map || !state.near) return;
    const { lat, lon } = state.near.place;
    nearCircle = map.addCircle(lat, lon, state.radius * METERS_PER_MILE);
    nearPin = map.addMarker({ lat, lon, size: 18, zIndex: 2000, html: '<div class="map-pin start"></div>' });
    return nearCircle.bounds;
  }

  function stationHtml(s, best, label, planned) {
    const ev = s.kind === 'charger';
    const cls = (ev ? `ev ${s.speed} ${best ? 'best' : ''}` : `${s.tesco ? 'tesco' : ''} ${best ? 'best' : ''} ${isStale(s) ? 'stale' : ''}`) + (planned ? ' plan' : '');
    const text = ev ? `⚡${s.maxKw ?? '?'}kW` : fmt(priceAt(s).p, 1);
    return label ? `<div class="st-pill ${cls}">${text}</div>` : `<div class="st-dot ${cls}"></div>`;
  }

  function renderLegend(show) {
    const legend = $('#mapLegend');
    legend.classList.toggle('hidden', !show);
    legend.innerHTML = isEV()
      ? '<span><i class="lg ultra"></i>Ultra-rapid</span><span><i class="lg rapid"></i>Rapid</span><span><i class="lg fast"></i>Fast / slow</span>'
      : '<span><i class="lg cheapest"></i>Cheapest</span><span><i class="lg tesco"></i>Tesco</span><span><i class="lg other"></i>Other</span><span><i class="lg stale"></i>Unchanged for a month+</span>';
  }

  const whereText = (s, short) => (state.mode === 'near' || s.along == null
    ? `${fmt(s.off, 1)} mi away`
    : short ? `${fmt(s.along, 0)} mi in · ${fmt(s.off, 1)} mi off (~${detourMinutes(s.off)} min)`
      : `${fmt(s.along, 0)} mi into the trip · ${fmt(s.off, 1)} mi off route, about ${detourMinutes(s.off)} min extra`);

  const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints > 1 || /iPhone|iPod/.test(navigator.userAgent));
  const directionsUrl = (s) => (isApple
    ? `https://maps.apple.com/?daddr=${s.lat},${s.lon}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=driving`);

  const chargerPrice = (s, long) => (s.price === 0 ? 'Free'
    : s.price != null ? `${fmt(s.price, 1)}p${long ? '/kWh' : ''}`
    : long && s.cost ? escapeHtml(s.cost) : long ? 'Not published' : 'price n/a');

  function chargerPopupHtml(s) {
    const speed = TripGeo.SPEEDS.find((x) => x.id === s.speed);
    return `<div class="pp-title">${escapeHtml(s.name)} <span class="tag ev ${s.speed}">${escapeHtml(speed?.label || '')}</span></div>
      <div class="pp-brand">${escapeHtml(s.operator)}</div>
      <div class="pp-addr">${escapeHtml(s.address)}</div>
      ${s.postcode ? `<div class="pp-postcode">${escapeHtml(s.postcode)}</div>` : ''}
      <div class="pp-prices">
        <span>Max power</span><span class="sel">${s.maxKw ? `${s.maxKw} kW` : 'Not published'}</span>
        <span>Chargers</span><span>${s.points || '—'}</span>
        <span>Connectors</span><span>${escapeHtml(s.connectors.join(', ') || '—')}</span>
        <span>Price</span><span>${chargerPrice(s, true)}</span>
      </div>
      <div class="pp-meta">${whereText(s)}</div>
      <div class="pp-actions">
        <a class="pp-btn pp-dir" href="${directionsUrl(s)}" target="_blank" rel="noopener">Directions</a>
        ${s.price != null ? `<button class="pp-btn" data-id="${escapeHtml(s.id)}">${state.mode === 'near' ? 'Use price' : 'Use this price'}</button>` : ''}
      </div>`;
  }

  function popupHtml(s) {
    if (s.kind === 'charger') return chargerPopupHtml(s);
    const sel = priceAt(s)?.grade;
    const rows = Object.entries(s.prices).map(([g, p]) =>
      `<span class="${g === sel ? 'sel' : ''}">${GRADE_NAMES[g] || g}</span><span class="${g === sel ? 'sel' : ''}">${fmt(p, 1)}p</span>`).join('');
    const updated = ago(s.updated);
    const brand = s.brand && !s.name.toLowerCase().startsWith(s.brand.toLowerCase()) ? `<div class="pp-brand">${escapeHtml(s.brand)}</div>` : '';
    return `<div class="pp-title">${escapeHtml(s.name)} ${s.tesco ? '<span class="tag tesco">TESCO</span>' : ''}</div>
      ${brand}
      <div class="pp-addr">${escapeHtml(s.address)}</div>
      ${s.postcode ? `<div class="pp-postcode">${escapeHtml(s.postcode)}</div>` : ''}
      <div class="pp-prices">${rows}</div>
      <div class="pp-meta">${whereText(s)}${updated ? ` · <span class="${isOld(s) ? 'age' : ''}">price last changed ${updated}</span>` : ''}</div>
      ${valueText(s, valueBasis(visibleStations())).replace('s-value', 'pp-value s-value')}
      <div class="pp-actions">
        <a class="pp-btn pp-dir" href="${directionsUrl(s)}" target="_blank" rel="noopener">Directions</a>
        <button class="pp-btn" data-id="${escapeHtml(s.id)}">${state.mode === 'near' ? 'Use price' : 'Use this price'}</button>
      </div>`;
  }

  function drawStations() {
    if (!map) return;
    clearStations();
    const list = state.showPrices ? visibleStations() : [];
    renderLegend(list.length > 0);
    if (!list.length) return;

    const ev = isEV();
    const best = ev ? fastest(list) : cheapest(list);
    const planned = plannedIds();
    // Fuel: cheapest first. Chargers: fastest first.
    const byPrice = [...list].sort(ev ? (a, b) => (b.maxKw || 0) - (a.maxKw || 0) : (a, b) => isStale(a) - isStale(b) || priceAt(a).p - priceAt(b).p);
    let labelled = null;
    if (list.length > 25 && map.getZoom() < 12) {
      labelled = new Set(byPrice.slice(0, 10));
      const tesco = byPrice.find((s) => s.tesco);
      if (tesco) labelled.add(tesco);
    }
    [...byPrice].reverse().forEach((s) => {
      const isBest = s === best, isPlan = planned.has(s.id);
      const label = !labelled || labelled.has(s) || isPlan;
      const marker = map.addMarker({
        lat: s.lat, lon: s.lon, html: stationHtml(s, isBest, label, isPlan),
        zIndex: isPlan ? 1600 : isBest ? 1500 : label ? 800 : s.tesco ? 500 : 0,
        popup: () => popupHtml(s),
      });
      stationMarkers.set(s.id, marker);
    });
  }

  $('#showPrices').checked = state.showPrices;
  $('#showPrices').addEventListener('change', (e) => { state.showPrices = e.target.checked; persist(); drawStations(); });

  // ---------------------------------------------------------------- station list
  const stopsCard = $('#stopsCard');
  $('#tescoOnly').addEventListener('change', (e) => { state.tescoOnly = e.target.checked; renderStops(); });

  const speedFilter = $('#speedFilter');
  speedFilter.innerHTML = TripGeo.SPEEDS.map((s) =>
    `<label class="chip-toggle speed ${s.id}" title="${s.range}"><input type="checkbox" value="${s.id}" ${state.speeds.has(s.id) ? 'checked' : ''} /><span>${s.label}</span></label>`).join('');
  speedFilter.addEventListener('change', (e) => {
    if (e.target.checked) state.speeds.add(e.target.value); else state.speeds.delete(e.target.value);
    persist(); refreshStations();
  });
  $('#sortPrice').addEventListener('change', (e) => { state.sortPrice = e.target.checked; renderStops(); });

  function focusStation(id) {
    const s = curStations().find((x) => x.id === id);
    if (!s || !map) return;
    map.flyTo(s.lat, s.lon, 13);
    setTimeout(() => {
      const m = stationMarkers.get(id);
      if (m) m.openPopup();
      else map.openPopupAt(s.lat, s.lon, popupHtml(s));
    }, 900);
    if (stacked()) $('.map-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function highlight(label, s, cls = '', value, extra = '') {
    if (!s) return `<div class="hl empty"><div class="hl-lbl">${label}</div><div class="hl-meta">None in range</div></div>`;
    return `<button type="button" class="hl ${cls}" data-id="${escapeHtml(s.id)}">
      <div class="hl-lbl">${label}</div>
      <div class="hl-price">${value ?? `${fmt(priceAt(s).p, 1)}p`}</div>
      <div class="hl-name">${escapeHtml(s.name)}</div>
      <div class="hl-meta">${whereText(s, true)}</div>
      ${extra}
    </button>`;
  }

  function renderStops() {
    const near = state.mode === 'near';
    const show = dataset().loaded && (near ? state.near : state.route);
    stopsCard.classList.toggle('hidden', !show);
    if (!show) return;
    stopsCard.classList.toggle('is-ev', isEV());
    if (isEV()) return renderChargers(near);

    $('#stopsTitle').textContent = near ? `Fuel prices near ${state.near.place.label}` : 'Fuel stations on your route';
    $('#stopsNote').textContent = 'Live prices from the UK Government Fuel Finder scheme. Detour is straight-line distance from the route.';
    showTripTools(near);

    const all = visibleStations();
    const best = cheapest(all), tesco = cheapest(all.filter((s) => s.tesco));
    const tescoCount = all.filter((s) => s.tesco).length;
    const staleCount = all.filter(isStale).length;
    const grade = GRADE_NAMES[GRADES[curFuel()][0]];
    $('#stopsSub').textContent = `${all.length} stations selling ${grade} · ${tescoCount} Tesco${staleCount ? ` · ${staleCount} unchanged for over a month` : ''} · prices downloaded ${ago(state.prices.updatedAt)}`;
    const bestLabel = near ? '★ Cheapest nearby' : `★ Cheapest ${WHERE_LABEL[state.where]}`;
    // On a trip, the cheapest pump is not always the best deal once the detour is counted.
    const basis = valueBasis(all);
    const value = basis && basis.best !== best && basis.net(basis.best) > basis.net(best) + 0.1 ? basis.best : null;
    const extra = (s) => (basis && s ? valueText(s, basis) : '');
    $('#highlights').innerHTML = all.length
      ? (value ? highlight('★ Best value after the detour', value, 'best', null, extra(value)) : '') +
        highlight(value ? `Cheapest ${WHERE_LABEL[state.where]}` : bestLabel, best, value ? '' : 'best', null, extra(best)) +
        highlight('<span class="tag tesco">TESCO</span> Cheapest Tesco', tesco, '', null, extra(tesco))
      : '';
    $('#highlights').classList.toggle('three', Boolean(value));
    renderValueHelp(basis);

    const order = (s) => (near ? s.off : s.along);
    const list = (state.tescoOnly ? all.filter((s) => s.tesco) : all)
      .sort(state.sortPrice ? (a, b) => isStale(a) - isStale(b) || priceAt(a).p - priceAt(b).p || order(a) - order(b) : (a, b) => order(a) - order(b));

    $('#stopsList').innerHTML = list.length ? list.slice(0, 60).map((s) => {
      const pr = priceAt(s), age = ageLabel(s);
      const tag = s.tesco && !/tesco/i.test(s.name) ? ' <span class="tag tesco">TESCO</span>' : '';
      return `<li data-id="${escapeHtml(s.id)}" class="${s === best ? 'best' : ''} ${isStale(s) ? 'stale' : ''}">
        <span class="s-name">${escapeHtml(s.name)}${tag}</span>
        <span class="s-price">${fmt(pr.p, 1)}p<small>${pr.grade}${age ? ` · <span class="age">${age}</span>` : ''}</small></span>
        <span class="s-meta">${whereText(s, true)} · ${escapeHtml([s.postcode, s.address].filter(Boolean).join(' · '))}</span>
        ${valueText(s, basis)}
      </li>`;
    }).join('') : `<li class="none">${near ? 'No stations match. Try a bigger radius.' : `No stations ${WHERE_LABEL[state.where]} match. Try a wider detour${state.where !== 'all' ? ' or another part of the trip' : ''}.`}</li>`;
  }
  function renderValueHelp(basis) {
    const el = $('#valueHelp');
    if (!basis) { el.textContent = ''; return; }
    const fill = state.level == null
      ? `a ${fmt(tankSize() * 0.75, 0)} L fill (three quarters of a ${fmt(tankSize(), 0)} L tank; set how full it is above to be exact)`
      : 'the fill you\'d need at each station, from your tank level';
    const vs = basis.ref ? `the cheapest station right on your route (${escapeHtml(basis.ref.name)}, ${fmt(basis.price, 1)}p)` : `the typical price on the route (${fmt(basis.price, 1)}p)`;
    el.innerHTML = `Savings compare ${fill} with ${vs}, after the fuel used to drive the detour there and back.`;
  }

  function renderChargers(near) {
    $('#valueHelp').textContent = '';
    $('#highlights').classList.remove('three');
    $('#stopsTitle').textContent = near ? `EV chargers near ${state.near.place.label}` : 'EV chargers on your route';
    showTripTools(near);
    $('#stopsNote').textContent = 'Charge points from GRIDSERVE and Open Charge Map. GRIDSERVE prices include VAT; other prices are as listed by the operator. Detour is straight-line distance from the route.';

    const all = visibleStations();
    const anyInRange = curStations().filter((s) => s.off <= limit());
    const counts = TripGeo.SPEEDS.map((sp) => `${anyInRange.filter((s) => s.speed === sp.id).length} ${sp.label.toLowerCase()}`).filter((t) => !t.startsWith('0 '));
    $('#stopsSub').textContent = `${all.length} charging location${all.length === 1 ? '' : 's'} shown${counts.length ? ` · ${counts.join(', ')} in range` : ''} · updated ${ago(state.chargers.updatedAt)}`;

    const fast = fastest(all), cheap = cheapest(all);
    $('#highlights').innerHTML = all.length
      ? highlight('⚡ Fastest', fast, '', fast ? `${fast.maxKw ?? '?'} kW` : '') +
        highlight('★ Cheapest per kWh', cheap, 'best', cheap ? chargerPrice(cheap) : '')
      : '';

    const order = (s) => (near ? s.off : s.along);
    const byPrice = (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || (b.maxKw || 0) - (a.maxKw || 0);
    const list = [...all].sort(state.sortPrice ? byPrice : (a, b) => order(a) - order(b));

    $('#stopsList').innerHTML = list.length ? list.slice(0, 60).map((s) => `
      <li data-id="${escapeHtml(s.id)}" class="${s === cheap ? 'best' : ''}">
        <span class="s-name">${escapeHtml(s.name)} <span class="tag ev ${s.speed}">${SPEED_LABEL[s.speed]}</span></span>
        <span class="s-price">${s.maxKw ?? '?'} kW<small>${s.price != null ? chargerPrice(s, true) : 'price n/a'}</small></span>
        <span class="s-meta">${whereText(s, true)} · ${escapeHtml([s.connectors.join(', '), s.postcode].filter(Boolean).join(' · '))}</span>
      </li>`).join('')
      : `<li class="none">${state.speeds.size ? (near ? 'No chargers match. Try a bigger radius or another speed.' : 'No chargers match. Try a wider detour or another speed.') : 'Choose at least one charger speed.'}</li>`;
  }

  function showTripTools(near) {
    $('#detourBox').classList.toggle('hidden', near);
    $('#whereBox').classList.toggle('hidden', near);
    $('#detourHelp').classList.toggle('hidden', near);
    if (!near && state.route) $('#whereHelp').textContent = `“Near” means within ${fmt(zoneRadius(), zoneRadius() < 2 ? 1 : 0)} mi of the start or the destination.`;
  }
  function renderDetourHelp() {
    const d = state.detour;
    $('#detourHelp').textContent = `How far you'll go off your route to fill up: up to ${d === 0.5 ? '½' : d} mi, about ${detourMinutes(d)} min extra driving.`;
  }
  renderDetourHelp();

  $('#stopsList').addEventListener('click', (e) => { const li = e.target.closest('li[data-id]'); if (li) focusStation(li.dataset.id); });
  $('#highlights').addEventListener('click', (e) => { const b = e.target.closest('.hl[data-id]'); if (b) focusStation(b.dataset.id); });

  // Prices are downloaded every 30 minutes. If the file is much older than that, the
  // download has stopped, so say so rather than show old prices as if they were live.
  const NOTICE_HOURS = 3;
  function renderDataNotice() {
    const el = $('#dataNotice'), data = dataset();
    const hours = (Date.now() - Date.parse(data.updatedAt || '')) / 36e5;
    const show = !isEV() && data.loaded && hours > NOTICE_HOURS;
    el.classList.toggle('hidden', !show);
    if (show) el.textContent = `Prices were last downloaded ${ago(data.updatedAt)}, so some may have changed since. Check the price at the pump.`;
  }

  function refreshStations() { drawStations(); renderStops(); renderPriceHint(); renderDataNotice(); }

  // ---------------------------------------------------------------- modes
  function setMode(mode) {
    state.mode = mode; persist();
    modeSeg.set(mode, false);
    document.body.dataset.mode = mode;
    $('.hero h1').innerHTML = HERO[mode][0];
    $('.hero p').textContent = HERO[mode][1];
    $('#tripForm').classList.toggle('hidden', mode !== 'trip');
    $('#nearForm').classList.toggle('hidden', mode !== 'near');
    $('#resultCard').classList.toggle('hidden', mode !== 'trip');
    renderSaved();
    if (mode === 'data') { history.replaceState(null, '', '#data'); window.scrollTo({ top: 0 }); return; }
    if (location.hash === '#data') history.replaceState(null, '', location.pathname + location.search);
    if (map) { map.resize(); redrawMap(true); }
    renderStops(); renderPriceHint(); renderDataNotice();
  }
  const modeSeg = segmented($('#mode'), state.mode, setMode);

  // ---------------------------------------------------------------- area search
  const nearForm = $('#nearForm'), nearMsg = $('#nearMsg'), nearBtn = $('#nearBtn');
  segmented($('#nearFuel'), state.nearFuel, (v) => {
    state.nearFuel = v; persist();
    if (v === 'electric') loadChargers();
    if (state.mode === 'near') refreshStations();
  });
  segmented($('#radius'), state.radius, (v) => { state.radius = Number(v); persist(); if (state.near) nearForm.requestSubmit(); });
  $('#nearLocateBtn').addEventListener('click', () => useMyLocation(
    $('#nearLocateBtn'), state, 'nearPlace', $('#nearPlace'),
    () => nearForm.requestSubmit(),
    (m) => { nearMsg.textContent = m; },
  ));

  nearForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    nearMsg.textContent = '';
    if (isEV()) await loadChargers();
    if (!dataset().loaded) {
      nearMsg.textContent = isEV() ? 'Charge point data is unavailable right now.' : 'Live prices are unavailable right now. Try again shortly.';
      return;
    }
    nearBtn.classList.add('loading'); nearBtn.disabled = true;
    try {
      const place = await resolve(state, 'nearPlace', $('#nearPlace'), 'Enter a town, postcode or address.');
      state.near = {
        place,
        stations: state.prices.index ? state.prices.index.near(place.lat, place.lon, state.radius) : [],
        chargers: state.chargers.index ? state.chargers.index.near(place.lat, place.lon, state.radius) : [],
      };
      if (map) redrawMap(true);
      renderStops(); renderPriceHint();
      if (stacked()) $('.map-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      nearMsg.textContent = err.message;
    } finally {
      nearBtn.classList.remove('loading'); nearBtn.disabled = false;
    }
  });

  // ---------------------------------------------------------------- trip calculation
  const tripForm = $('#tripForm'), calcBtn = $('#calcBtn'), formMsg = $('#formMsg');
  function showError(m) { formMsg.textContent = m; }

  tripForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    calcBtn.classList.add('loading'); calcBtn.disabled = true;
    try {
      const rows = $$('.stop-row', stopsEditor);
      const points = [];
      for (const [i, stop] of state.stops.entries()) {
        const n = state.stops.length;
        const empty = i === 0 ? 'Enter a starting point.' : i === n - 1 ? 'Enter a destination.' : `Enter stop ${letter(i)} or remove it.`;
        points.push(await resolve(stop, 'place', $('input', rows[i]), empty));
      }
      if (state.fuel === 'electric') await loadChargers();
      const roundTrip = state.trip === 'return';
      const r = await services.route(roundTrip ? [...points, points[0]] : points);
      state.route = { ...r, points, roundTrip };
      state.chargeChoice = pendingChargeChoice || {};
      pendingChargeChoice = null;
      updateCharges();
      state.routeStations = state.prices.index ? state.prices.index.alongRoute(r.geometry.coordinates, ROUTE_SEARCH_MILES) : [];
      state.routeChargers = state.chargers.index ? state.chargers.index.alongRoute(r.geometry.coordinates, ROUTE_SEARCH_MILES) : [];
      if (GRADES[state.fuel] && !userPrice()) applyAutoPrice();
      if (map) redrawMap(true);
      renderStops(); renderPriceHint();
      render(true);
      $('#resultCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      showError(err.message);
    } finally {
      calcBtn.classList.remove('loading'); calcBtn.disabled = false;
    }
  });

  let shownCost = 0, raf;
  function animateCost(el, to) {
    cancelAnimationFrame(raf);
    const from = shownCost, start = performance.now();
    const tick = (t) => {
      const k = Math.min(1, (t - start) / 700);
      shownCost = from + (to - from) * (1 - Math.pow(1 - k, 3));
      el.textContent = gbp(shownCost);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  function render(fresh = false) {
    const r = state.route;
    if (!r) { $('#resBadge').textContent = state.trip === 'return' ? 'Return trip' : 'One way'; return; }

    const miles = r.meters / METERS_PER_MILE;
    const km = r.meters / 1000;
    const legMiles = r.legs.map((l) => l.meters / METERS_PER_MILE);
    const price = state.fuels[state.fuel].price;
    const efficiency = effectiveEfficiency();
    const ev = state.fuel === 'electric';
    const units = ev ? miles / efficiency : (miles / efficiency) * LITRES_PER_GALLON;
    const fuelCost = (units * price) / 100;
    const extra = chargesTotal();
    const cost = fuelCost + extra;

    const card = $('#resultCard');
    card.classList.add('has');
    if (fresh) { card.classList.remove('pop'); void card.offsetWidth; card.classList.add('pop'); }

    // With passengers, the cost each is what people want to know, so it becomes the headline.
    const split = state.people > 1;
    animateCost($('#resCost'), split ? cost / state.people : cost);
    const what = extra ? 'trip cost' : 'fuel cost';
    $('#resTripLabel').textContent = split
      ? `${extra ? 'Trip' : 'Fuel'} cost each, split ${state.people} ways${r.roundTrip ? ', there and back' : ''}`
      : `Estimated ${what}${r.roundTrip ? ', there and back' : ''}`;
    $('#resBadge').textContent = r.points.length > 2
      ? `${r.points.length} stops${r.roundTrip ? ' · return' : ''}`
      : r.roundTrip ? 'Return trip' : 'One way';
    const parts = extra ? `${gbp(fuelCost)} ${ev ? 'charging' : 'fuel'} + ${gbp(extra)} road charges` : '';
    $('#resPerPerson').innerHTML = split ? `<b>${gbp(cost)}</b> in total${parts ? ` · ${parts}` : ''}` : parts || '&nbsp;';
    $('#resDist').textContent = `${fmt(miles, miles < 100 ? 1 : 0)} mi`;
    const miText = (m) => `${fmt(m, m < 100 ? 1 : 0)} mi`;
    $('#resDistSub').textContent = r.roundTrip && r.points.length === 2
      ? `${miText(legMiles[0])} each way`
      : r.legs.length > 1 ? `${r.legs.length} legs · ${fmt(km, 0)} km` : `${fmt(km, 0)} km`;
    $('#resTime').textContent = duration(r.seconds);
    const legsList = $('#resLegs');
    legsList.classList.toggle('hidden', r.legs.length < 2);
    legsList.innerHTML = r.legs.map((leg, i) => {
      const to = i + 1 < r.points.length ? i + 1 : 0;
      return `<li><span class="leg-route"><b>${letter(i)}</b><span class="leg-arrow">→</span><b>${letter(to)}</b>
        <span class="leg-name">${escapeHtml(r.points[to].label)}</span></span>
        <span class="leg-stats">${miText(legMiles[i])} · ${duration(leg.seconds)}</span></li>`;
    }).join('');
    $('#resFuelLbl').textContent = ev ? 'Energy used' : 'Fuel used';
    $('#resFuel').textContent = ev ? `${fmt(units, 1)} kWh` : `${fmt(units, 1)} L`;
    $('#resFuelSub').textContent = `at ${fmt(efficiency, 1)} ${effUnit()} · ${fmt(price, 1)}p`;
    $('#resPerMile').textContent = `${fmt((fuelCost / miles) * 100, 1)}p`;
    $('#resPerMileSub').innerHTML = split ? `${fmt((fuelCost / miles) * 100 / state.people, 1)}p each${extra ? ', fuel only' : ''}` : extra ? 'fuel only' : '&nbsp;';
    renderFuelPlan();
    renderCharges();
    // Move the "running low" pin if the economy, tank or level changed where it falls.
    if (map && lowKey(fuelPlan()) !== drawnLow) { clearMap(); drawRoute(); drawStations(); }
    $('#resultActions').classList.remove('hidden');
    lastResult = { miles, cost, fuelCost, extra, split };
  }
  let lastResult = null;

  // ---------------------------------------------------------------- fuel plan (results card)
  const frac = (x) => `${fmt(Math.max(0, Math.round(x * 100)), 0)}%`;
  function renderFuelPlan() {
    const el = $('#fuelPlan'), plan = fuelPlan();
    el.classList.toggle('hidden', !plan);
    if (!plan) { el.innerHTML = ''; return; }
    const u = plan.ev ? 'kWh' : 'L', r = state.route;
    const timeAt = (mile) => duration((r.seconds * mile) / plan.total);
    const rangeLeft = (units) => `about ${fmt(Math.max(0, units / plan.per), 0)} mi`;
    const price = (s) => (plan.ev ? (s.price != null ? chargerPrice(s, true) : 'price not published') : `${fmt(priceAt(s).p, 1)}p`);
    const cost = (x) => {
      const p = plan.ev ? x.s.price : priceAt(x.s)?.p;
      return p > 0 ? ` (${gbp((x.fill * p) / 100)})` : '';
    };
    let head, body = '';
    if (!plan.stops.length && plan.missing == null) {
      head = `${plan.ev ? 'Enough charge' : 'Enough fuel'} for the whole trip`;
      body = `<p>You'll arrive with about ${frac(plan.arrive / plan.tank)} left (${fmt(plan.arrive, 0)} ${u}, ${rangeLeft(plan.arrive)}).</p>`;
    } else {
      head = plan.firstLow < 1
        ? `${plan.ev ? 'Charge' : 'Fill up'} near the start`
        : `${plan.ev ? 'Charge' : 'Fuel'} gets low around mile ${fmt(plan.firstLow, 0)}, about ${timeAt(plan.firstLow)} in`;
      body = `<ol class="fp-stops">${plan.stops.map((x, i) => `
        <li><button type="button" class="fp-stop" data-id="${escapeHtml(x.s.id)}">
          <span class="fp-n">${i + 1}</span>
          <span class="fp-main"><b>${escapeHtml(x.s.name)}</b> · ${price(x.s)}
            <small>Mile ${fmt(x.at, 0)} (${timeAt(x.at)} in), ${fmt(x.s.off, 1)} mi off route · arrive with ${frac(x.left / plan.tank)} · ${plan.ev ? 'charge to 80%' : 'fill'} about ${fmt(x.fill, 0)} ${u}${cost(x)}</small></span>
        </button></li>`).join('')}</ol>`;
      if (plan.missing != null) {
        body += `<p class="fp-warn">${plan.loaded
          ? `No ${plan.ev ? 'rapid chargers' : 'stations with prices'} within your max detour before mile ${fmt(plan.missing, 0)}. Try a wider detour below, and don't leave it late.`
          : `${plan.ev ? 'Charger' : 'Price'} data hasn't loaded, so no stop can be suggested yet.`}</p>`;
      } else if (plan.arrive != null) {
        body += `<p>Then you'll arrive with about ${frac(plan.arrive / plan.tank)} left.</p>`;
      }
    }
    el.innerHTML = `<div class="fp-head"><span class="fp-icon" aria-hidden="true">${plan.ev ? '⚡' : '⛽'}</span>${head}</div>${body}
      ${plan.stops.length || plan.missing != null ? `<p class="fp-note">Assumes ${plan.ev ? 'you charge to 80% at rapid chargers and want 20% in reserve' : 'you fill to full and keep 15% in reserve'}, picking the cheapest within your max detour (${state.detour === 0.5 ? '½' : state.detour} mi) in the 50 miles before you'd run low.</p>` : ''}`;
  }
  $('#fuelPlan').addEventListener('click', (e) => { const b = e.target.closest('.fp-stop'); if (b) focusStation(b.dataset.id); });

  // ---------------------------------------------------------------- road charges
  let pendingChargeChoice = null;
  function updateCharges() {
    const r = state.route;
    state.charges = r ? TripCharges.detect({
      steps: r.steps, coords: r.geometry.coordinates,
      vehicle: { year: state.vehicle?.fuel === state.fuel ? state.vehicle.year : null, fuel: state.fuel },
    }) : [];
    drawChargeZones();
  }
  const included = (c) => c.amount > 0 && (state.chargeChoice[c.id] ?? c.include);
  const chargesTotal = () => state.charges.filter(included).reduce((n, c) => n + c.amount, 0);
  function renderCharges() {
    const el = $('#charges'), list = state.charges;
    el.classList.toggle('hidden', !list.length);
    if (!list.length) { el.innerHTML = ''; return; }
    const link = (c) => (c.url ? ` <a href="${c.url}" target="_blank" rel="noopener">Check or pay</a>` : '');
    el.innerHTML = `<div class="ch-head">Road charges on this route</div>${list.map((c) => {
      const name = `${escapeHtml(c.name)}${c.count > 1 ? ` <span class="ch-x">× ${c.count}</span>` : ''}`;
      if (c.kind === 'warning' || c.exempt || c.amount == null) {
        const icon = c.exempt ? '✓' : '!';
        return `<div class="ch-row info ${c.exempt ? 'ok' : 'warn'}"><span class="ch-icon">${icon}</span>
          <span class="ch-name">${name}</span><span class="ch-amt">${c.exempt ? '£0' : '—'}</span>
          <span class="ch-note">${escapeHtml(c.note)}${link(c)}</span></div>`;
      }
      return `<label class="ch-row"><input type="checkbox" data-id="${c.id}" ${included(c) ? 'checked' : ''} />
        <span class="ch-name">${name}</span><span class="ch-amt">${c.about ? '~' : ''}${gbp(c.amount)}</span>
        <span class="ch-note">${c.unsure ? '<b>Only if your car misses the standard</b>: tick to add it. ' : ''}${escapeHtml(c.note)}${link(c)}</span></label>`;
    }).join('')}<p class="ch-foot">Ticked charges are added to the trip cost. Prices are for a car and change from time to time, so check before you go. Zones are charged once a day; tolls each time you cross.</p>`;
  }
  $('#charges').addEventListener('change', (e) => {
    const box = e.target.closest('input[data-id]');
    if (!box) return;
    state.chargeChoice[box.dataset.id] = box.checked;
    render();
  });

  // ---------------------------------------------------------------- toast
  let toastTimer;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ---------------------------------------------------------------- share
  // The link carries the places and the figures used, so whoever opens it sees the same trip.
  const b64 = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (str) => new TextDecoder().decode(Uint8Array.from(atob(str.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
  const round5 = (n) => Math.round(n * 1e5) / 1e5;
  function shareUrl() {
    const r = state.route, f = state.fuels[state.fuel];
    const data = {
      s: r.points.map((p) => [p.label, round5(p.lat), round5(p.lon)]), r: r.roundTrip ? 1 : 0,
      f: state.fuel, e: effectiveEfficiency(), p: f.price, n: state.people,
      c: state.charges.filter(included).map((c) => c.id),
    };
    return `${location.origin}${location.pathname}#t=${b64(JSON.stringify(data))}`;
  }
  function shareText() {
    const r = state.route, res = lastResult, pts = r.points;
    const route = pts.map((p) => p.label).join(' → ') + (r.roundTrip ? ` → ${pts[0].label}` : '');
    const lines = [
      `${route}`,
      `${fmt(res.miles, res.miles < 100 ? 1 : 0)} miles, about ${duration(r.seconds)} driving.`,
      `${state.fuel === 'electric' ? 'Charging' : 'Fuel'}: ${gbp(res.fuelCost)}${res.extra ? `, road charges: ${gbp(res.extra)}` : ''}. Total ${gbp(res.cost)}.`,
    ];
    if (res.split) lines.push(`Split ${state.people} ways: ${gbp(res.cost / state.people)} each.`);
    return lines.join('\n');
  }
  $('#shareBtn').addEventListener('click', async () => {
    if (!state.route || !lastResult) return;
    const url = shareUrl(), text = shareText();
    if (navigator.share) {
      try { await navigator.share({ title: 'Trip cost', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast('Trip details and link copied');
    } catch {
      prompt('Copy this link to share the trip:', url);
    }
  });
  function loadShared() {
    const m = location.hash.match(/^#t=([\w-]+)/);
    if (!m) return false;
    history.replaceState(null, '', location.pathname + location.search);
    let d;
    try { d = JSON.parse(unb64(m[1])); } catch { return false; }
    if (!Array.isArray(d.s) || d.s.length < 2) return false;
    const fuel = DEFAULTS[d.f] ? d.f : state.fuel;
    state.fuel = fuel; fuelSeg.set(fuel, false);
    const f = state.fuels[fuel];
    if (d.e > 0) { f.efficiency = d.e; delete f.estimated; delete f.base; }
    if (d.p > 0) usePrice(d.p, 'the price in the shared link', fuel);
    state.people = Math.min(9, Math.max(1, Number(d.n) || 1));
    $('#people').textContent = state.people;
    if (Array.isArray(d.c)) pendingChargeChoice = Object.fromEntries(d.c.map((id) => [id, true]));
    loadPlaces(d.s.map(([label, lat, lon]) => ({ label: String(label), detail: '', lat: Number(lat), lon: Number(lon) })), Boolean(d.r));
    syncFuelInputs(); renderMileageHint();
    toast('Showing a shared trip');
    return true;
  }
  // Put a list of places into the stops editor and work the trip out.
  function loadPlaces(points, roundTrip) {
    state.stops = points.slice(0, MAX_STOPS).map((p) => ({ id: nextStopId++, place: p, text: p.label }));
    renderStopInputs();
    state.trip = roundTrip ? 'return' : 'single';
    tripSeg.set(state.trip, false);
    if (state.mode !== 'trip') setMode('trip');
    tripForm.requestSubmit();
  }

  // ---------------------------------------------------------------- regular trips
  // Saved on this device only. Costs are worked out afresh with today's economy and price,
  // so they follow fuel prices as they change.
  const TRIPS_KEY = 'tripxyz-trips';
  let trips = [];
  try { trips = JSON.parse(localStorage.getItem(TRIPS_KEY) || '[]').filter((t) => t && Array.isArray(t.points)); } catch { trips = []; }
  const saveTrips = () => localStorage.setItem(TRIPS_KEY, JSON.stringify(trips));
  const tripKey = (points, roundTrip) => `${roundTrip ? 'R' : 'S'}:${points.map((p) => `${round5(p.lat)},${round5(p.lon)}`).join(';')}`;
  const WEEKS_PER_MONTH = 52 / 12;

  // The price a regular trip is costed at: your own typed price if you have one, else
  // today's typical (median) UK price, so it doesn't depend on one trip's cheapest station.
  function regularPrice(fuel) {
    const f = state.fuels[fuel];
    if (f.userPrice && !f.priceNote) return { p: f.price, basis: 'your price' };
    const g = GRADES[fuel]?.[0], avg = state.prices.averages?.[g];
    if (avg) return { p: avg, basis: 'today\'s typical UK price' };
    return { p: f.price, basis: 'your price' };
  }
  function tripCost(t) {
    const miles = t.meters / METERS_PER_MILE;
    const units = miles * unitsPerMile(t.fuel);
    return (units * regularPrice(t.fuel).p) / 100 + (t.charges || 0);
  }

  let saveTimes = 5;
  $('#saveBtn').addEventListener('click', () => {
    const form = $('#saveForm');
    if (!form.classList.contains('hidden')) { form.classList.add('hidden'); return; }
    const r = state.route, key = tripKey(r.points, r.roundTrip);
    const existing = trips.find((t) => t.key === key);
    $('#saveName').value = existing?.name || `${r.points[0].label} → ${r.points[r.points.length - 1].label}`.slice(0, 40);
    saveTimes = existing?.perWeek || 5;
    $('#saveTimes').textContent = saveTimes;
    form.classList.remove('hidden');
    $('#saveName').focus(); $('#saveName').select();
  });
  $('#saveForm').addEventListener('click', (e) => {
    const b = e.target.closest('[data-times]');
    if (!b) return;
    saveTimes = Math.min(21, Math.max(1, saveTimes + Number(b.dataset.times)));
    $('#saveTimes').textContent = saveTimes;
  });
  $('#saveForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = state.route;
    if (!r) return;
    const key = tripKey(r.points, r.roundTrip);
    const t = {
      key, name: $('#saveName').value.trim() || 'My trip', perWeek: saveTimes, roundTrip: r.roundTrip,
      points: r.points.map((p) => ({ label: p.label, detail: p.detail || '', lat: round5(p.lat), lon: round5(p.lon) })),
      meters: r.meters, seconds: r.seconds, fuel: state.fuel, charges: chargesTotal(),
    };
    const i = trips.findIndex((x) => x.key === key);
    if (i >= 0) trips[i] = t; else trips.unshift(t);
    saveTrips();
    $('#saveForm').classList.add('hidden');
    renderSaved();
    toast(i >= 0 ? 'Regular trip updated' : 'Saved to your regular trips');
  });

  function renderSaved() {
    const card = $('#savedCard');
    card.classList.toggle('hidden', !trips.length || state.mode !== 'trip');
    if (!trips.length) return;
    const fuels = [...new Set(trips.map((t) => t.fuel))];
    $('#savedSub').textContent = `Costed at ${fuels.map((f) => `${fmt(regularPrice(f).p, 1)}p${f === 'electric' ? '/kWh' : ''} (${regularPrice(f).basis})`).join(' and ')} and your economy, so they follow fuel prices. Saved on this device.`;
    let month = 0;
    $('#savedList').innerHTML = trips.map((t, i) => {
      const per = tripCost(t), week = per * t.perWeek;
      month += week * WEEKS_PER_MONTH;
      const miles = t.meters / METERS_PER_MILE;
      return `<li data-i="${i}">
        <button type="button" class="sv-open" data-i="${i}" title="Open this trip">
          <span class="sv-name">${escapeHtml(t.name)}</span>
          <span class="sv-meta">${fmt(miles, miles < 100 ? 1 : 0)} mi${t.roundTrip ? ' there and back' : ''} · ${gbp(per)} a trip${t.charges ? ' incl. charges' : ''}</span>
        </button>
        <div class="sv-times stepper" aria-label="Times a week">
          <button type="button" data-step="-1" data-i="${i}" aria-label="Fewer times a week">−</button><output>${t.perWeek}×</output><button type="button" data-step="1" data-i="${i}" aria-label="More times a week">+</button>
        </div>
        <span class="sv-cost"><b>${gbp(week)}</b>/wk<small>${gbp(week * WEEKS_PER_MONTH)}/month</small></span>
        <button type="button" class="icon-btn sv-del" data-del="${i}" title="Remove" aria-label="Remove ${escapeHtml(t.name)}">${icons.remove}</button>
      </li>`;
    }).join('');
    $('#savedTotal').innerHTML = trips.length > 1 ? `All regular trips: <b>${gbp(month)}</b> a month, ${gbp(month * 12)} a year` : `About <b>${gbp(month * 12)}</b> a year`;
  }
  $('#savedList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]'), step = e.target.closest('[data-step]'), open = e.target.closest('.sv-open');
    if (del) { trips.splice(Number(del.dataset.del), 1); saveTrips(); renderSaved(); return; }
    if (step) {
      const t = trips[Number(step.dataset.i)];
      t.perWeek = Math.min(21, Math.max(1, t.perWeek + Number(step.dataset.step)));
      saveTrips(); renderSaved(); return;
    }
    if (open) {
      const t = trips[Number(open.dataset.i)];
      if (t.fuel !== state.fuel && DEFAULTS[t.fuel]) { state.fuel = t.fuel; fuelSeg.set(t.fuel, false); syncFuelInputs(); renderMileageHint(); persist(); }
      loadPlaces(t.points, t.roundTrip);
      window.scrollTo({ top: $('#tripForm').getBoundingClientRect().top + window.scrollY - 80, behavior: 'smooth' });
    }
  });

  // ---------------------------------------------------------------- theme and home
  function applyTheme(theme, remember) {
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.setAttribute('data-theme', theme);
    document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'light' ? '#f2f2f5' : '#000000');
    if (remember) localStorage.setItem('tripxyz-theme', theme);
    setTimeout(() => root.classList.remove('theme-switching'), 400);
    initMap();
  }
  $('#themeToggle').addEventListener('click', () => applyTheme(currentTheme() === 'light' ? 'dark' : 'light', true));
  // Follow the phone or computer setting until the user picks a theme themselves.
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => {
    if (!localStorage.getItem('tripxyz-theme')) applyTheme(e.matches ? 'light' : 'dark', false);
  });

  $('#homeLink').addEventListener('click', (e) => {
    e.preventDefault();
    if (state.mode !== 'trip') setMode('trip');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // ---------------------------------------------------------------- feedback (Tally)
  // Replies go to the Tally dashboard, so this costs nothing to host.
  const tallyId = CONFIG.feedbackTallyFormId;
  let tallyScript = null;
  const loadTally = () => (tallyScript ??= new Promise((resolve, reject) => {
    if (window.Tally) return resolve();
    const s = document.createElement('script');
    s.src = 'https://tally.so/widgets/embed.js';
    s.async = true;
    s.onload = () => (window.Tally ? resolve() : reject(new Error('Tally did not load')));
    s.onerror = reject;
    document.head.appendChild(s);
  }));
  async function openFeedback() {
    try {
      await loadTally();
      // Side pop-up in the bottom-right corner, matching the Tally embed settings.
      // Tally turns it into a full-width sheet on small phone screens.
      Tally.openPopup(tallyId, {
        width: 376, emoji: { text: '👋', animation: 'wave' }, autoClose: 3000,
        hiddenFields: { page: { near: 'area-search', data: 'fuel-data' }[state.mode] || 'trip', theme: currentTheme() },
      });
    } catch {
      tallyScript = null;
      window.open(`https://tally.so/r/${encodeURIComponent(tallyId)}`, '_blank', 'noopener');
    }
  }
  if (tallyId) {
    $$('.feedback-trigger, .feedback-trigger-wrap').forEach((el) => el.classList.remove('hidden'));
    $$('.feedback-trigger').forEach((b) => b.addEventListener('click', openFeedback));
  }

  // ---------------------------------------------------------------- price trends, outlook and news
  let priceHistory = null, market = null;
  const longDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const shortDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt(Math.abs(n), 1)}p`;
  const outlookOf = () => (market?.outlook?.crude ? market.outlook : null);

  segmented($('#trendFuel'), state.trendFuel, (v) => { state.trendFuel = v; renderTrend(); });

  function renderTrend() {
    const box = $('#trendChart'), pts = priceHistory?.points || [];
    TripTrends.chart(box, { history: priceHistory, outlook: outlookOf(), fuel: state.trendFuel });
    if (pts.length < 2) { $('#trendSub').textContent = ''; $('#trendNote').textContent = ''; return; }
    const first = pts[0], last = pts[pts.length - 1];
    const moves = ['E10', 'B7'].filter((g) => first[g] && last[g]).map((g) => {
      const d = last[g] - first[g];
      return `${g === 'E10' ? 'petrol' : 'diesel'} ${d < 0 ? 'down' : 'up'} ${fmt(Math.abs(d), 1)}p (${fmt(Math.abs(d / first[g]) * 100, 0)}%)`;
    });
    $('#trendSub').textContent = `Typical price per litre (the middle of ${fmt(last.n)} stations) since ${longDay(first.d)}: ${moves.join(', ')}.`;
    const est = pts.some((p) => p.est);
    $('#trendNote').innerHTML = `<span class="chart-key">
        <span><i style="border-color:var(--green)"></i>Petrol (E10)</span><span><i style="border-color:var(--chart-diesel)"></i>Diesel (B7)</span>
        ${est ? '<span><i class="est" style="border-color:var(--text-2)"></i>Estimated</span>' : ''}
        ${outlookOf() ? '<span><i class="fc" style="border-color:var(--text-2)"></i>Outlook and likely range</span>' : ''}
      </span>${est ? 'Estimated days fill gaps when prices weren\'t downloaded, assuming each station\'s price moved steadily up to its last change. ' : ''}A new point is added with each price download.`;
  }

  function renderOutlook() {
    const el = $('#outlook'), o = outlookOf();
    const upcoming = (market?.outlook?.upcoming || []).filter((e) => !o || e.date > o.until);
    const later = upcoming.length ? `<ul class="ol-drivers">${upcoming.map((e) => `<li><span class="ic">📅</span><span><b>Coming up, ${longDay(e.date)}:</b> ${escapeHtml(e.title)}. <a href="${e.url}" target="_blank" rel="noopener">Details</a></span></li>`).join('')}</ul>` : '';
    if (!o) {
      el.innerHTML = `<p>${market ? 'Oil prices couldn\'t be fetched at the last price download, so there is no outlook right now.' : 'The outlook appears once the price downloader has fetched oil prices and news.'}</p>${later}`;
      return;
    }
    const box = (g, name) => {
      const x = o.grades[g];
      if (!x) return '';
      const dir = x.change > 0.75 ? 'up' : x.change < -0.75 ? 'down' : 'flat';
      const head = dir === 'flat' ? 'About the same' : `${dir === 'up' ? '↑' : '↓'} ${fmt(Math.abs(x.change), 1)}p`;
      return `<div class="ol-box ${dir}"><div class="lbl">${name} by ${shortDay(o.until)}</div><div class="big2">${head}</div>
        <div class="rng">Likely ${fmt(x.low, 1)}–${fmt(x.high, 1)}p · now ${fmt(x.now, 1)}p${x.past != null ? ` · ${signed(x.past)} in the last 2 weeks` : ''}</div></div>`;
    };
    const icon = { crude: '🛢️', tax: '🏛️', news: '📰' };
    el.innerHTML = `<div class="ol-row">${box('E10', 'Petrol')}${box('B7', 'Diesel')}</div>
      <ul class="ol-drivers">${o.drivers.map((d) => `<li><span class="ic">${icon[d.kind] || '•'}</span><span>${escapeHtml(d.text)}${d.url ? ` <a href="${d.url}" target="_blank" rel="noopener">Details</a>` : ''}</span></li>`).join('')}</ul>
      ${later}
      <span class="ol-conf">Confidence: ${o.confidence}. A guide from oil prices, the pound and known tax changes, worked out with each price download${market?.inputs?.at ? ` (market data from ${ago(market.inputs.at)})` : ''}. It can't foresee sudden events.</span>`;
  }

  function renderNews() {
    const list = market?.news || [];
    $('#newsCard').classList.toggle('hidden', !list.length);
    $('#newsList').innerHTML = list.slice(0, 10).map((n) => `<li><a href="${escapeHtml(n.link)}" target="_blank" rel="noopener">
      <span class="n-title">${escapeHtml(n.title)}</span>
      <span class="n-meta">${escapeHtml(n.source || '')} · ${shortDay(n.date)}</span>
      ${n.tone ? `<span class="n-tone ${n.tone > 0 ? 'up' : 'down'}">${n.tone > 0 ? '↑ rising' : '↓ falling'}</span>` : ''}
    </a></li>`).join('');
  }

  function renderCostFacts() {
    const C = TripCharges;
    const item = (name, value, note, url) => `<li><span class="cf-name">${escapeHtml(name)}</span><span class="cf-val">${escapeHtml(value)}</span>
      <span class="cf-note">${escapeHtml(note)}${url ? ` <a href="${url}" target="_blank" rel="noopener">More</a>` : ''}</span></li>`;
    $('#costFacts').innerHTML = `
      <div class="cf-group"><h4>Tax in every litre</h4><ul class="cf-list">${C.FACTS.taxes.map((f) => item(f.name, f.value, f.note, f.url)).join('')}</ul>
      <p>Prices checked December 2026. Zones and tolls show on the map when a trip or price search goes through them, and any on your route are added to the trip cost.</p></div>
      <div class="cf-group"><h4>Charging zones</h4><ul class="cf-list">${C.ZONES.filter((z) => !z.warning).map((z) => item(z.name, z.id === 'congestion' ? '£18 a day' : `${gbp(z.price({}))} a day`, z.note({}), z.url)).join('')}
        ${item('Scotland\'s low emission zones', '£60 fine', 'Glasgow, Edinburgh, Aberdeen and Dundee. No charge to pay, but cars that miss the standard (petrol before 2006, diesel before late 2015) are fined for driving in.', 'https://www.lowemissionzones.scot/')}</ul></div>
      <div class="cf-group"><h4>Tolls for a car</h4><ul class="cf-list">${C.TOLLS.map((t) => item(t.name, `${t.about ? '~' : ''}${gbp(t.price)}`, t.note, t.url)).join('')}</ul></div>`;
  }

  async function loadTrends() {
    const [h, m] = await Promise.allSettled([services.history(), services.market()]);
    priceHistory = h.status === 'fulfilled' ? h.value : null;
    market = m.status === 'fulfilled' ? m.value : null;
    renderTrend(); renderOutlook(); renderNews();
  }
  renderCostFacts();

  // ---------------------------------------------------------------- start up
  initMap();
  loadPrices().then(renderSaved);
  renderSaved();
  if (!loadShared() && location.hash === '#data') setMode('data');
  document.body.dataset.mode = state.mode;
  loadTrends();
  if (state.fuel === 'electric' || state.nearFuel === 'electric') loadChargers();
  services.config()
    .then((c) => { vehicleLookup = Boolean(c.vehicleLookup); })
    .catch(() => { vehicleLookup = false; })
    .finally(() => {
      if (!vehicleLookup) showVehicleMessage('Registration lookup is off on this site. Choose your fuel and enter your economy below.');
    });
})();
