// Road charges a route may run into: tolls, London's Congestion Charge and ULEZ, and the
// clean air zones that charge private cars. Shared by the browser and Node (for tests).
//
// Prices are for a car and were checked in December 2026. They change, so the page labels
// them as approximate and links drivers to the official pages to check and pay.
// Zone outlines are simplified, so a route only counts as entering a zone when it goes
// clearly inside it, not when it runs along the edge.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo.js'));
  else root.TripCharges = factory(root.TripGeo);
})(typeof self !== 'undefined' ? self : this, function (TripGeo) {
  'use strict';

  // Tolls are found from the road names and numbers the routing service gives for each step.
  // Each crossing is charged every time it is used, so a return trip pays twice.
  const TOLLS = [
    {
      id: 'dartford', at: [51.4645, 0.2597], name: 'Dartford Crossing', price: 3.5,
      match: (s) => /queen elizabeth ii bridge|dartford (crossing|tunnel)/i.test(s.name) || (s.toll && /\bA282\b/.test(s.ref)),
      note: 'Charged 6am to 10pm, free overnight. Pay online by midnight the next day: there are no booths.',
      url: 'https://www.gov.uk/pay-dartford-crossing-charge',
    },
    {
      id: 'm6toll', at: [52.6635, -1.9585], name: 'M6 Toll', price: 11.6, about: true,
      match: (s) => /\bM6 Toll\b/i.test(`${s.ref} ${s.name}`),
      note: 'Full-route car price by card. It varies by time of day and junction; the free M6 is the alternative.',
      url: 'https://www.m6toll.co.uk/',
    },
    {
      id: 'mersey-gateway', at: [53.3452, -2.7305], name: 'Mersey Gateway / Silver Jubilee Bridge', price: 2.4,
      match: (s) => /mersey gateway|silver jubilee bridge/i.test(s.name),
      note: 'No booths: pay online by midnight the next day. Halton residents can register to cross free.',
      url: 'https://www.merseyflow.co.uk/',
    },
    {
      id: 'mersey-tunnels', at: [53.4065, -3.0045], name: 'Mersey Tunnels', price: 2.4,
      match: (s) => /queensway tunnel|kingsway tunnel/i.test(s.name),
      note: 'Pay at the toll plaza, or less with a Fast Tag.',
      url: 'https://www.merseytravel.gov.uk/tunnels/',
    },
    {
      id: 'humber', at: [53.7064, -0.4510], name: 'Humber Bridge', price: 2,
      match: (s) => /humber bridge/i.test(s.name),
      note: 'Price without a toll account; account holders pay less.',
      url: 'https://www.humberbridge.co.uk/',
    },
    {
      id: 'tyne', at: [54.9893, -1.4835], name: 'Tyne Tunnel', price: 2.6,
      match: (s) => /tyne tunnel/i.test(s.name),
      note: 'No booths: pay online by midnight the next day.',
      url: 'https://www.tt2.co.uk/',
    },
  ];

  // Zones are charged once a day however often you go in and out. Outlines are [lat, lon].
  const CONGESTION = [
    [51.5131, -0.1589], [51.5203, -0.1695], [51.5226, -0.1570], [51.527, -0.133], [51.5308, -0.123],
    [51.5322, -0.1058], [51.5256, -0.0876], [51.5246, -0.0775], [51.5152, -0.072], [51.5055, -0.0754],
    [51.495, -0.08], [51.4946, -0.1005], [51.4861, -0.124], [51.488, -0.1271], [51.4965, -0.144], [51.5027, -0.1527],
  ];
  // Greater London, which the ULEZ has covered since August 2023.
  const LONDON = [
    [51.6918, -0.11], [51.67, 0.015], [51.63, 0.14], [51.615, 0.23], [51.56, 0.33], [51.49, 0.21],
    [51.46, 0.19], [51.42, 0.15], [51.35, 0.12], [51.29, 0.04], [51.3, -0.06], [51.3, -0.16],
    [51.33, -0.23], [51.33, -0.32], [51.38, -0.34], [51.42, -0.46], [51.46, -0.51], [51.53, -0.5],
    [51.63, -0.5], [51.64, -0.36], [51.65, -0.27], [51.67, -0.18],
  ];

  const ZONES = [
    {
      id: 'congestion', name: 'London Congestion Charge', shape: { polygon: CONGESTION }, margin: 0.08,
      price: (v) => (v.fuel === 'electric' ? 13.5 : 18), applies: () => true,
      note: (v) => `Daily charge, 7am to 6pm every day except Christmas Day; free outside those hours.${v.fuel === 'electric' ? ' Electric cars pay £13.50 on Auto Pay, otherwise £18.' : ''}`,
      url: 'https://tfl.gov.uk/modes/driving/congestion-charge',
    },
    {
      id: 'ulez', name: 'London ULEZ', shape: { polygon: LONDON }, margin: 0.5, price: () => 12.5, standard: 'euro',
      note: () => 'Daily charge, all day, only for cars that miss the standard: most petrol cars from 2006 and diesels from late 2015 meet it.',
      url: 'https://tfl.gov.uk/modes/driving/ultra-low-emission-zone',
    },
    {
      id: 'birmingham', name: 'Birmingham Clean Air Zone', shape: { lat: 52.4796, lon: -1.899, radius: 1.0 }, margin: 0.1, price: () => 8, standard: 'euro',
      note: () => 'Daily charge inside the A4540 Middleway ring road, only for cars that miss the standard (petrol before 2006, diesel before late 2015).',
      url: 'https://www.gov.uk/clean-air-zones',
    },
    {
      id: 'bristol', name: 'Bristol Clean Air Zone', shape: { lat: 51.453, lon: -2.594, radius: 0.7 }, margin: 0.1, price: () => 9, standard: 'euro',
      note: () => 'Daily charge in the city centre, only for cars that miss the standard (petrol before 2006, diesel before late 2015).',
      url: 'https://www.bristol.gov.uk/residents/streets-travel/bristols-caz',
    },
    // Scotland's low emission zones have no charge to pay: cars that miss the standard are
    // not allowed in, and are fined. So these are warnings, never added to the cost.
    ...[
      ['glasgow', 'Glasgow', 55.861, -4.254, 0.6],
      ['edinburgh', 'Edinburgh', 55.951, -3.196, 0.6],
      ['aberdeen', 'Aberdeen', 57.147, -2.096, 0.4],
      ['dundee', 'Dundee', 56.462, -2.971, 0.4],
    ].map(([id, city, lat, lon, radius]) => ({
      id: `lez-${id}`, name: `${city} Low Emission Zone`, shape: { lat, lon, radius }, margin: 0.1, warning: true, standard: 'euro',
      note: () => 'No charge to pay, but cars that miss the standard (petrol before 2006, diesel before late 2015) are fined £60 for driving in.',
      url: 'https://www.lowemissionzones.scot/',
    })),
  ];

  // Whether a car meets the Euro 4 petrol / Euro 6 diesel standard, judged from its year.
  // true, false, or null when we can't tell.
  function meetsStandard(v) {
    if (v.fuel === 'electric') return true;
    if (!v.year) return null;
    if (v.fuel === 'petrol') return v.year >= 2006;
    if (v.fuel === 'diesel') return v.year >= 2016 ? true : v.year < 2015 ? false : null;
    return null;
  }

  // ---------------------------------------------------------------- geometry
  function insidePolygon(lat, lon, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [yi, xi] = poly[i], [yj, xj] = poly[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  // Distance in miles from a point to a line between two points, on a flat local projection.
  function toSegment(lat, lon, a, b) {
    const kx = 69 * Math.cos((lat * Math.PI) / 180), ky = 69;
    const ax = (a[1] - lon) * kx, ay = (a[0] - lat) * ky, bx = (b[1] - lon) * kx, by = (b[0] - lat) * ky;
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy);
  }
  function edgeDistance(lat, lon, poly) {
    let d = Infinity;
    for (let i = 0; i < poly.length; i++) d = Math.min(d, toSegment(lat, lon, poly[i], poly[(i + 1) % poly.length]));
    return d;
  }
  // How far inside a zone a point is, in miles (negative when outside).
  function depth(lat, lon, shape) {
    if (shape.polygon) {
      const d = edgeDistance(lat, lon, shape.polygon);
      return insidePolygon(lat, lon, shape.polygon) ? d : -d;
    }
    return shape.radius - TripGeo.miles(lat, lon, shape.lat, shape.lon);
  }

  // ---------------------------------------------------------------- detection
  // steps: [{ name, ref, toll }] in driving order. coords: route line as [[lon, lat], ...].
  function detect({ steps = [], coords = [], vehicle = {} }) {
    const out = [];

    // Count each time a toll is used: a run of steps on the same toll is one crossing.
    const passes = new Map();
    let prev = null, unknownToll = false;
    for (const s of steps) {
      const step = { name: s.name || '', ref: s.ref || '', toll: Boolean(s.toll) };
      const t = TOLLS.find((x) => x.match(step));
      const id = t ? t.id : null;
      if (id && id !== prev) passes.set(id, (passes.get(id) || 0) + 1);
      if (!t && step.toll) unknownToll = true;
      prev = id;
    }
    for (const t of TOLLS) {
      const n = passes.get(t.id);
      if (!n) continue;
      out.push({ id: t.id, kind: 'toll', name: t.name, count: n, each: t.price, amount: t.price * n, about: Boolean(t.about), include: true, note: t.note, url: t.url });
    }
    if (unknownToll) {
      out.push({ id: 'other-toll', kind: 'toll', name: 'Other toll road', count: 1, each: null, amount: null, include: false, note: 'The route uses a toll road we have no price for. Check the cost before you travel.' });
    }

    const meets = meetsStandard(vehicle);
    for (const z of ZONES) {
      const enters = coords.some(([lon, lat]) => depth(lat, lon, z.shape) > z.margin);
      if (!enters) continue;
      if (z.standard && meets === true) {
        out.push({ id: z.id, kind: 'zone', name: z.name, amount: 0, include: false, exempt: true, note: vehicle.fuel === 'electric' ? 'No charge for electric cars.' : `No charge: a ${vehicle.year} ${vehicle.fuel} car meets the standard.`, url: z.url });
        continue;
      }
      if (z.warning) {
        out.push({ id: z.id, kind: 'warning', name: z.name, amount: null, include: false, note: z.note(vehicle), url: z.url, likely: meets === false });
        continue;
      }
      const each = z.price(vehicle);
      // A charge that depends on the car is only added when we know the car misses the standard.
      const include = z.standard ? meets === false : true;
      out.push({ id: z.id, kind: 'zone', name: z.name, count: 1, each, amount: each, include, unsure: Boolean(z.standard && meets == null), note: z.note(vehicle), url: z.url });
    }
    return out;
  }

  // Other things in the price of a trip, for the page's "what goes into a trip's cost" list.
  const FACTS = {
    taxes: [
      { name: 'Fuel duty', value: '52.95p a litre', note: 'Fixed per litre for petrol and diesel. A temporary 5p cut has been extended to 1 July 2027, when duty goes back to 57.95p: about 6p a litre more at the pump with VAT.', url: 'https://www.gov.uk/government/publications/fuel-duty-extension-to-the-cut-in-rates-to-july-2027/extension-to-the-cut-in-fuel-duty-rates-to-july-2027' },
      { name: 'VAT on fuel', value: '20%', note: 'Charged on top of the fuel and the duty, so about a sixth of the pump price. Home charging an EV has 5% VAT; public chargers have 20%.' },
    ],
  };

  return { TOLLS, ZONES, FACTS, detect, meetsStandard, depth };
});
