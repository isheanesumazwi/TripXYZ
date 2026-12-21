# TripXYZ

> I simply got bored of looking for fuel on journeys, and found it easy enough to build this.

TripXYZ works out how far a UK car journey is and what the fuel will cost, using live pump prices from stations along the way. It can also show the cheapest fuel around any town, postcode or your current location.

**Live site:** https://isheanesumazwi.github.io/TripXYZ/

![TripXYZ trip planner](docs/screenshot.png)

## Features

- **Trip cost.** Pick a start and destination, one way or return. TripXYZ shows the total distance in miles, the drive time, the fuel used and the cost. It can also split the cost between passengers, and then shows the cost each as the headline figure.
- **Multiple stops.** Tap **+ Add stop** to plan A → B → C and beyond, up to 10 stops. Stops can be moved up or removed, and each leg's distance and time is listed. A return trip drives back from the last stop to the start.
- **Live prices on the route.** Every station within your chosen detour of the route is shown on the map. The price per litre defaults to the cheapest station on the route. You can tap the lowest, median or highest price on the route, pick any station, or type your own price, and your choice is kept when you recalculate. Filter stations to near the start, on the way or near your destination, since many people fill up before setting off. A station's price time is when it last changed, so prices unchanged for over a week are labelled, and those unchanged for over a month are greyed out and left out of the cheapest pick. If the price file itself is more than 3 hours old, a notice says when prices were last downloaded.
- **Is the detour worth it?** On a trip, each station shows how much you'd save, or lose, compared with the cheapest station right on your route, for the amount you'd put in, after the fuel used to drive there and back. When a pricier station closer to the road works out better, it is shown as the best value.
- **Where to fill up.** Set your tank size and how full it is now, and TripXYZ shows where on the trip you'll run low, marks it on the map, and suggests the cheapest station within your detour in the 50 miles before then. Long trips get more than one stop. Electric cars use the battery size, charge level and rapid chargers.
- **Road charges.** Tolls (Dartford Crossing, M6 Toll, Mersey Gateway, Mersey Tunnels, Humber Bridge, Tyne Tunnel), London's Congestion Charge and ULEZ, and the Birmingham and Bristol clean air zones are found on the route and can be added to the trip cost. Charges that depend on the car's age are only added when the registration shows it misses the standard. Scotland's low emission zones are flagged as a warning.
- **Share a trip.** Send the route, cost and split to the people you're travelling with. The link opens the same trip with the same figures.
- **Regular trips.** Save a commute or school run with how many times a week you make it, and see the weekly, monthly and yearly cost. Costs use today's typical price, so they follow fuel prices. Saved on your device only.
- **Price history.** A chart of typical UK petrol and diesel prices since the app started, with a point added at every price download. Days when prices weren't downloaded are estimated and drawn dotted.
- **Two-week price outlook.** Each price download also fetches Brent crude, the pound-to-dollar rate and fuel news headlines. The outlook says whether pump prices are likely to rise or fall over the next two weeks, and by roughly how much, with the reasons: crude moves not yet passed on to the pumps, known fuel duty changes, and the tone of the news. It is a guide, and says how confident it is.
- **Fuel data page.** A third tab, next to Fuel prices, with the price history chart, the outlook, the news and everything else that goes into a trip's cost: fuel duty, VAT, the charging zones and tolls. Link to it directly with `#data`.
- **Charges on the map.** Tolls and charging zones appear on the map only when your trip goes through them or your price search covers them.
- **Fills the screen.** On landscape screens the map sits beside the form and stays in view while you scroll. Portrait screens and phones stack everything, with the map straight after the form.
- **Fuel prices in an area.** Search a place or use your location, choose a radius, and see every nearby station sorted by price.
- **EV charging.** Choose Electric on a trip, or EV charging in the area search, to see public charge points with their power, connectors and price per kWh. Filter by slow, fast, rapid or ultra-rapid, and use any charger's price for the trip.
- **Station details and directions.** Tap any station for its address, postcode and every fuel price, then open driving directions in Apple Maps or Google Maps.
- **Prices switch.** Hide all station markers to see just the route, and show them again with one tap.
- **Registration lookup.** Enter a UK number plate to get the make, model, fuel type and engine size, plus an estimated MPG.
- **Mileage adjustment.** Older engines use a little more fuel, so an economy figure estimated from a registration is reduced for high mileage, using the car's MOT history. A figure you type yourself is taken as your real-world economy and used exactly as entered.
- **Works on a phone.** The layout is built mobile-first and the price toggle keeps the map readable.

<img src="docs/phone.png" alt="TripXYZ on a phone" width="320" />

## How it works

| Part | Source |
|---|---|
| Place search | [Photon](https://photon.komoot.io), built on OpenStreetMap |
| Driving route, distance and time | [OSRM](https://project-osrm.org) public routing server |
| Map | Google Maps when a key is set in `public/config.js`, otherwise OpenStreetMap with Leaflet |
| Vehicle lookup API | [Netlify Functions](https://docs.netlify.com/build/functions/overview/) |
| EV charge points | [GRIDSERVE Open Data API](https://www.gridserve.com/open-data/) and [Open Charge Map](https://openchargemap.org) |
| Live fuel prices | [UK Government Fuel Finder](https://www.gov.uk/guidance/access-the-latest-fuel-prices-and-forecourt-data-via-api-or-email) open data |
| Vehicle details and mileage | [DVSA MOT History API](https://documentation.history.mot.api.gov.uk) |
| CO₂ figure, optional | [DVLA Vehicle Enquiry Service](https://developer-portal.driver-vehicle-licensing.api.gov.uk) |

The website is a static page, so it runs free on GitHub Pages. Everything that needs a secret key happens out of sight of the browser:

1. Fuel Finder refuses requests from cloud servers such as GitHub Actions and Netlify, so prices are downloaded on a Mac every 30 minutes (`scripts/publish-prices.sh`) and pushed to the `prices` branch. The same run adds the day's typical prices to `history.json`, and fetches oil prices (Yahoo Finance, with FRED and the ECB as fallbacks) and Google News headlines into `market.json` with the price outlook. Market data is refreshed every two hours at most. The GitHub Action then publishes all three with the site in `data/`.
2. In the browser, TripXYZ plans the route, then finds the stations within a few miles of it using a simple spatial grid.
3. The route goes through every stop in order, and a return trip adds the drive home from the last stop.
4. The cost is `total miles ÷ mpg × 4.546 litres per gallon × price per litre`. Petrol is priced as E10 unleaded and diesel as B7.
5. Registration lookup needs the MOT History API key, so the browser asks a small Netlify function instead. The function holds the key as a secret setting, only answers requests from the TripXYZ site, and is rate limited. Locally, the Node server does the same job.

### The numbers

- **MPG from a registration** is estimated from the official CO₂ figure when a DVLA key is set, with a 10% real-world correction. Otherwise it is estimated from engine size, fuel type and age.
- **Mileage** only adjusts an estimated economy. It has no effect up to 20,000 miles. After that, economy drops about 1% per 10,000 miles, up to 15%. Electric cars get half that. The economy field always shows the figure actually used.
- **Price outlook** compares crude oil in pence per litre over the last week with three weeks earlier. Pump prices usually follow within two weeks, so that difference, plus 20% VAT, is the expected change; falls are passed on at 70% because retailers cut more slowly than they raise. Known fuel duty changes in the window are added. The likely range widens with the size of the move. News headlines are scored as rising or falling and only affect the stated confidence.
- **Detour savings** compare each station's price with the cheapest station within 0.3 mi of the route (or the typical price if there isn't one), for the fill you'd need there (three quarters of the tank if you haven't set a level), and subtract the fuel used to drive the detour.
- **Running low** means 15% of the tank left (20% for an EV). After each suggested stop the tank is full (80% for an EV).
- **Road charges** are a car's prices, checked in December 2026. Zone outlines are simplified, so a route only counts when it goes clearly inside a zone. Always check the official page, linked from each charge, before you travel.
- **Detour** is the straight-line distance from a station to the route. The time shown is a rough guide: the distance there and back, plus a third for roads, at 22 mph.

These are estimates. Real fuel use depends on traffic, speed, load and weather.

## Run it locally

You need Node 18 or newer. There are no dependencies to install.

```bash
cp .env.example .env    # add your API keys
npm start               # http://localhost:3000
```

Running locally turns on registration lookup and keeps live prices refreshed every hour.

| Variable | Used for |
|---|---|
| `MOT_API_KEY`, `MOT_CLIENT_ID`, `MOT_CLIENT_SECRET`, `MOT_TOKEN_URL` | Registration lookup |
| `DVLA_API_KEY` | Optional CO₂ figure for a better MPG estimate |
| `FUEL_FINDER_CLIENT_ID`, `FUEL_FINDER_CLIENT_SECRET` | Live fuel prices |
| `GRIDSERVE_API_KEY` | GRIDSERVE charge points with live tariffs |
| `OCM_API_KEY` | Charge points from every other UK network, refreshed once a day |

## Deploy to GitHub Pages

1. Go to **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Go to **Settings → Secrets and variables → Actions** and add `GRIDSERVE_API_KEY` and `OCM_API_KEY`.
3. Push to `main`, or run the **Deploy to GitHub Pages** workflow by hand.

### Fuel prices from a Mac

The Fuel Finder API refuses requests from GitHub's and Netlify's servers, so a Mac downloads the prices instead:

```bash
zsh scripts/install-price-schedule.sh
```

This copies the repo to `~/Library/Application Support/TripXYZ`, copies the two `FUEL_FINDER_*` settings from `.env`, and runs `scripts/publish-prices.sh` every 30 minutes while the Mac is awake. Each run pushes the prices to the `prices` branch and starts the Pages workflow. The log is at `~/Library/Logs/tripxyz-prices.log`. The workflow warns when the prices it publishes are more than 3 hours old. To stop the schedule, run `launchctl bootout gui/$(id -u)/com.tripxyz.prices`.

### Vehicle lookup API on Netlify

`netlify/functions/vehicle.mts` serves `/api/vehicle` and `/api/config`. To set it up on your own Netlify account:

1. Create a Netlify project and deploy this repo to it. `netlify.toml` already points at the function.
2. In **Project configuration → Environment variables**, add `MOT_API_KEY`, `MOT_CLIENT_ID`, `MOT_CLIENT_SECRET` and `MOT_TOKEN_URL`. Mark them as secret and include the **Functions** scope. `DVLA_API_KEY` is optional.
3. Set `ALLOWED_ORIGINS` if your site isn't at `https://isheanesumazwi.github.io`.
4. Redeploy so the function picks up the new settings.
5. Change the Netlify address in `public/config.js` if yours is different.

### Google Maps

1. In Google Cloud, enable the **Maps JavaScript API** and create an API key.
2. Under **Application restrictions**, choose **Websites** and add your site, for example `https://isheanesumazwi.github.io/*` and `http://localhost:3000/*`.
3. Under **API restrictions**, allow only the Maps JavaScript API.
4. Put the key in `googleMapsKey` in `public/config.js`. Optionally create a Map ID in **Map Management** and put it in `googleMapId`.

Unlike the other keys, a Maps JavaScript key is loaded by the browser, so it is public by design. The website restriction is what stops anyone else using it. If the key is missing or rejected, the site falls back to OpenStreetMap.

## Keeping keys safe

- API keys live only in `.env`, which git ignores, in GitHub Actions secrets and in Netlify's secret environment variables.
- The public site only ever receives the finished price list, never a key.

## Project structure

```
public/            Static website (deployed to GitHub Pages)
  index.html
  styles.css
  app.js           UI, routing, cost calculation
  geo.js           Station data format and spatial search (shared with Node)
  charges.js       Tolls, congestion and clean air zones on a route (shared with Node)
  trends.js        Price history chart
  map.js           Map layer: Google Maps, with OpenStreetMap as the fallback
  config.js        Optional address of a hosted API server
  data/            Published fuel prices
server.js          Local server: vehicle lookup and live price cache
lib/vehicle.js     Vehicle lookup shared by the local server and Netlify
netlify/           Netlify function for the hosted vehicle lookup API
fuel.js            Fuel Finder download and normalisation
chargers.js        Charge point download: merges GRIDSERVE and Open Charge Map
lib/opencharge.js  Open Charge Map download, daily cache and price parsing
lib/history.js     Daily price history, filling missed days from stations' last price change
lib/market.js      Oil prices, exchange rate and news downloads, and the price outlook
scripts/           Price and charger downloads used by the GitHub Action
```

## Credits

Map data © OpenStreetMap contributors. Routing by OSRM. Place search by Photon. Fuel prices from the UK Government Fuel Finder scheme. Vehicle data from the DVSA and DVLA.

## Licence

[MIT](LICENSE)
