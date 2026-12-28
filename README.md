# Outlinr

A small geo mini-game on a 3D globe: you get a shape, either a country or a US state, find it on the globe and drop a pin. The closer and faster you are, the more points, and clues appear as the clock runs. Five rounds, a daily challenge that's the same for everyone, and a shareable result.

**Play:** https://mikaelajohansson.com/outlinr/

Built by [Mikaela Johansson](https://mikaelajohansson.com) as a focused, finished slice of the kind of thing I'd love to build: one mechanic, polished, that hopefully makes people smile.

## How it plays

1. A silhouette appears (a country or a US state, mixed, about one round in four is a state), shown on its own projection so the shape isn't stretched and its position gives nothing away.
2. You have 60 seconds. After 15 you get the population, after 30 the part of the world, after 45 the first letter. Need one sooner? "Get a clue" skips the clock ahead to it.
3. Spin and zoom the globe (drag, scroll, pinch, the + and − buttons, or the keyboard) and drop a pin where you think it is.
4. An arc flies from your pin to the answer, the country lights up, and the distance and points count up.
5. After five rounds you get your total and a row of 🟩🟨🟥 to share.

**Scoring:** distance points × a speed bonus. The speed bonus is 100 % at once and falls to 50 % when the time runs out; out of time with no pin dropped is 0, with a pin it counts as the guess.

**Distance points:** a pin inside the country is a perfect 5 000. Outside, distance is measured to the country's **nearest border, not its centre**. Measuring to the centre would punish a click just inside Russia's border for being thousands of kilometres from its middle. Points then fall off smoothly: `5000 × e^(−km / 2000)`, so 500 km away gives about 3 900 and 2 000 km about 1 800. States are much smaller, so a state uses 500 km instead of 2 000: 100 km off still gives about 4 100.

## Accessibility

Accessibility is a core part of how I work (I'm CPACC certified), so it's built in rather than added on:

- **Fully playable with the keyboard.** A crosshair sits in the middle of the screen: the arrow keys spin the globe under it (Shift for bigger steps), + and − zoom, Space drops a pin, Enter guesses. On a globe this falls out naturally; no separate "accessible mode".
- **Screen reader announcements** for each round, the pin position and the result ("It was Togo. You were 1,397 km away. 2,487 points."). Counting-up numbers are hidden from screen readers, which get the final values instead of every step.
- **Focus moves to where you act next:** the globe at the start of a round, "Next round" after a guess, the score at the end.
- **Respects "reduce motion":** no idle spin, no camera easing, the arc and numbers appear at their final state.
- **The timer can be turned off.** A time limit you can't switch off fails WCAG 2.2.1 (Timing Adjustable), and not everyone can find a place in 60 seconds. With the timer off clues only come when you ask, and cost the same as waiting would have, so the score stays comparable. The timer also pauses when the tab is hidden, with one exception: the timed daily for the leaderboard runs on the server's clock, which can't see the tab. The start screen says so before you play, and with the timer off the daily goes on a separate untimed board, so nobody has to race a clock to take part.
- **Clues are announced** to screen readers as they appear, along with a "10 seconds left" warning. C gives a clue from the keyboard.
- **Music has its own on/off button**, separate from the sound effects (WCAG 1.4.2, Audio Control). It never starts on page load, only after you press Play or the Music button. It fades in and out, pauses when the tab is hidden, and is downloaded only once it first plays.
- **Sound** is short synthesised tones that only play after you do something, with an on/off toggle that's remembered.
- **Zoom without a scroll wheel:** on-screen + and − buttons (named "Zoom in" and "Zoom out" for screen readers, disabled at the limits), pinch on touch screens, and + / − on the keyboard.
- **Contrast** meets WCAG AA, and buttons are at least 44 px tall. The header and buttons have their own background, so they stay readable over light land when zoomed in.

What it doesn't do: the game is about recognising a *visual* shape, so it isn't playable without sight. The silhouette has a text label, but describing the outline would give the answer away. That's a limit of the concept, not something I'd want to paper over.

## Tech

- **Vite + Svelte 5 + TypeScript**, in runes mode. The first version was React with react-three-fiber; it was ported to Svelte step by step, with the tests below checking that the game behaves the same
- **Three.js**, used directly: the scene is a handful of objects kept in sync from Svelte effects. The animated arc is three.js's own fat line (`Line2`)
- **d3-geo** for projections, distances, point-in-country tests and great-circle arcs
- **Country borders:** [Natural Earth](https://www.naturalearthdata.com/) 1:50m (public domain), via the [world-atlas](https://github.com/topojson/world-atlas) package
- **Population:** [Wikidata](https://www.wikidata.org) (CC0), fetched by `scripts/fetch-population.mjs` into `src/data/population.json`. Each clue shows the year of its figure, since Wikidata's newest number varies by country (from 2017 to this year)
- **Lakes:** Natural Earth 1:50m lakes (public domain), the 110 larger than 1 500 km², fetched by `scripts/fetch-lakes.mjs` into `src/data/lakes.json`
- **US states:** US Census Bureau boundaries (public domain), via the [us-atlas](https://github.com/topojson/us-atlas) package. The 50 states, without DC and the overseas territories
- **Vitest** for the geo maths, scoring, the daily picks and picking on the globe

### How it fits together

The files in `src/lib/` are plain TypeScript with no Svelte in them, so the game's logic can be tested without a browser. `src/state/` holds the small shared pieces of Svelte state (`.svelte.ts`), and `src/components/` and `App.svelte` handle input, display and the scene.

| File | What it does |
| --- | --- |
| `src/lib/geo.ts` | Country and state data, distance to nearest border, scoring. No three.js, so the multiplayer server can use it too |
| `src/lib/game.ts` | Round timing, clue times and speed bonus, seeded random picks for the daily challenge (no backend needed), share squares |
| `src/lib/view.ts` | Lat/lon ↔ 3D conversion, arcs, the camera model, and picking: which point on the globe is under the pointer |
| `src/lib/scene.ts` | The parts of the 3D scene as plain three.js: globe texture, highlight, border lines, fresnel atmosphere, arc |
| `src/lib/facts.ts` | Clues: population (from Wikidata) and a hand-written part of the world for every country and state |
| `src/App.svelte` | Wires the pieces together: settings, music, the camera, focus, and which panel shows |
| `src/state/game.svelte.ts` | The game flow: rounds, the clock, clues, guesses, results and what gets announced |
| `src/components/globeControls.ts` | Keyboard and pointer input on the globe (spin, zoom, pinch, pins), as a Svelte attachment |
| `src/components/Globe.svelte` | The renderer and frame loop, and keeping the scene in sync with the game: pins, highlight, arc |
| `src/components/Silhouette.svelte` | The country outline, on an azimuthal equal-area projection centred on it |
| `src/components/IntroPanel.svelte`, `RoundPanel.svelte`, `RevealPanel.svelte`, `SummaryPanel.svelte` | The start screen, the round in progress, the result after each round, and the score at the end |
| `src/state/settings.svelte.ts` | Settings remembered in localStorage, read defensively |
| `src/lib/leaderboard.ts` | The daily leaderboard's requests and answers, shared by the page and the server, and which dates are open |
| `server/daily.ts` | The rules of a daily game played through the server: its clock and scoring, so a score on the board was really played |
| `server/room.ts`, `src/lib/protocol.ts` | Live multiplayer rooms: the rules and the messages (built, not connected yet) |
| `server/cloudflare/` | The Cloudflare Worker: routes, the D1 database, checks on every request, and a Durable Object per room |
| `migrations/` | The database tables, as SQL |
| `src/lib/*.test.ts`, `server/**/*.test.ts` | Tests for the files above |
| `scripts/fetch-lakes.mjs` | Fetches the big lakes from Natural Earth |
| `scripts/fetch-population.mjs` | Fetches the latest population of every country and state from Wikidata |

Some decisions worth explaining:

- **The camera orbits; the globe never rotates.** A point on the globe's surface then converts straight to latitude and longitude, and the camera is fully described by four numbers (lat, lon, distance, field of view).
- **Picking is plain geometry.** Because the camera is just those numbers, finding the point under the pointer is a ray from the camera intersected with a unit sphere (`pickOnGlobe` in `view.ts`), instead of relying on three.js pointer events. It's easy to test and reason about.
- **The globe texture is drawn once** from the GeoJSON onto a canvas with d3-geo's equirectangular projection, which maps directly onto a three.js sphere: 8192 px wide where the graphics card and screen allow, 4096 on phones. The answer highlight is a second, transparent texture drawn per round.
- **Borders are real 3D lines, not part of the texture.** Painted into the image they got thick and blurry when zoomed in; as line geometry the GPU draws them 1 px wide at any zoom. The globe surface uses a small polygon offset so the lines just above it don't flicker.
- **Zoom is proportional:** each step multiplies the camera's height above the surface, so it feels the same far out and close in. Pins shrink as you zoom so they don't cover small countries.
- **One clock for both timer settings.** A clue isn't free: asking for it moves the round's clock forward to when it would have appeared. That's what keeps "take every clue straight away" from being the best strategy, and lets the timer-off mode share the same scoring.
- **Population is fetched at build time, not in the browser.** A script asks Wikidata's query service for every population figure and keeps the newest per place; the result is committed. The game stays fast and keeps working if Wikidata is down, and `pnpm data:population` refreshes it. Places are matched by code, not name (ISO 3166-1 numeric for countries, [P299](https://www.wikidata.org/wiki/Property:P299); FIPS for states, [P5087](https://www.wikidata.org/wiki/Property:P5087)), so Sweden is 752, [Q34](https://www.wikidata.org/wiki/Q34). One exception is set by hand: ISO 528 belongs to the Kingdom of the Netherlands, but the map shape is the country in Europe ([Q55](https://www.wikidata.org/wiki/Q55)).
- **The daily challenge** uses a seeded random number generator keyed on the date, so everyone gets the same five countries without a server.
- **The daily leaderboard scores on the server.** A score worked out in the browser can be faked from the dev tools, so for the board each pin goes to a Cloudflare Worker as it's dropped; the server keeps the clock and uses the same scoring function as the page. You play first and choose afterwards whether to add a name. No accounts: the first daily of the day counts, and one connection can add at most 5 scores a day (counted with a salted hash, never the IP address itself). If the server can't be reached, the game carries on in the page; it just can't go on the board. What this stops is a made-up score: every point on the board was earned by a pin the server timed. What it can't stop is a script that plays perfectly, since the page has to know each place to draw its outline, and so does anyone reading the code. Hiding the places on the server was considered and dropped: one throwaway game reveals them, and the daily would no longer work without the server. That risk is accepted, and handled by review instead: each score keeps its rounds' times and distances, so a script's fast, even play is easy to spot and remove (see [The server](#the-server)).
- **Only countries over about 30 000 km² are asked,** so Belgium is the smallest. Smaller ones are still on the map.
- **Countries and states are one pool of shapes.** The only differences are the score scale and the name: states are shown as "Georgia, USA", so Georgia the state can't be confused with Georgia the country. Another set, like Swedish counties, would just be added to the pool.
- **State lines are drawn once:** topojson's `mesh` gives only the lines between neighbouring states, so shared borders aren't drawn twice and coastlines come from the country data.
- **Lakes are drawn on top of the land.** The country shapes include lakes as land, so without them the Great Lakes were missing and Michigan, Wisconsin, Ohio and New York had no lake shores. The lakes are painted back as water and get shorelines like the coasts. Scoring still uses the country shapes, so a pin in Lake Michigan counts as the US.
- **Crimea is part of Ukraine, and Kaliningrad isn't part of Russia's outline.** The map data draws both inside Russia. Crimea is moved to Ukraine, as recognised internationally (UN General Assembly resolution 68/262), and merged into its outline with topojson's `merge` so no border is left across the isthmus. Kaliningrad stays on the map as land of its own, but isn't asked about or counted as Russia, so Russia's silhouette is the main part of the country.
- **Some countries are never asked, to keep the game out of today's sharpest conflicts:** Russia and Ukraine, whose border is contested in a war. Israel and Palestine aren't asked either, because they're below the size limit. They're all still on the map.
- **Disputed areas** that the data draws as separate shapes (Western Sahara, Somaliland, Northern Cyprus) are shown on the map but never asked about, so the game doesn't take a side.

## What I'd do next

- Live multiplayer rooms: the server side is built (`server/room.ts`, a Durable Object per room) but has no screens yet
- Difficulty levels, e.g. continents first, small countries later
- Load the map data separately to shrink the initial bundle (it's most of the 536 kB gzipped)

## How I used AI

<!-- TODO (Mikaela): write this section in your own words once you've gone
     through the code. Suggested points:
     - what you asked the AI tool to do, and what you decided yourself
     - what you checked, changed or rejected (e.g. three.js click events
       didn't fire reliably, so picking was rewritten as plain ray-sphere
       maths that's easier to verify)
     - which parts you can explain line by line
     - the port from React to Svelte: tests first, then one component at a
       time behind a temporary bridge, each step tried in the browser
     GeoGuessr say they want people who can evaluate what AI produces, so
     this is worth being specific and honest about. -->

## Run it locally

Needs Node 24 (see `.nvmrc`).

```sh
nvm use
pnpm install
pnpm dev
```

Then open http://localhost:5173/outlinr/. `pnpm test` runs the tests, `pnpm check` type-checks the Svelte files, and `pnpm build` type-checks everything and makes a static build in `dist/`.

## The server

The daily leaderboard runs on a Cloudflare Worker with a D1 (SQLite) database. Locally it needs no Cloudflare account:

```sh
cp .dev.vars.example .dev.vars   # then put a long random string in it
pnpm server:migrate              # creates the tables in a local database
pnpm server:dev                  # http://localhost:8787
```

To deploy it (once; after that, the `migrations apply` step when `migrations/` has a new file, then `deploy`):

```sh
pnpm exec wrangler login                           # in the browser
pnpm exec wrangler d1 create outlinr               # put the database_id in wrangler.jsonc
pnpm exec wrangler d1 migrations apply outlinr --remote
pnpm exec wrangler secret put IP_SALT              # paste a long random string
pnpm exec wrangler deploy
```

To review a board, with each score's rounds (put in the date, and `timed = 0` for the untimed board):

```sh
pnpm exec wrangler d1 execute outlinr --remote --command "SELECT id, name, score, game_seconds, rounds FROM scores WHERE date = '2026-12-28' AND timed = 1 ORDER BY score DESC LIMIT 20"
```

What a script looks like: near 25 000 with every round in about the same few seconds, and `game_seconds` barely more than the rounds added up (a person spends time reading each result). On the untimed board the rounds' seconds only count clues, so look at `game_seconds`. A fast expert is possible too, so look at several signs together before removing anything.

To remove a score, by its `id` from the query above, or every score with a name (e.g. something offensive):

```sh
pnpm exec wrangler d1 execute outlinr --remote --command "DELETE FROM scores WHERE id = 123"
pnpm exec wrangler d1 execute outlinr --remote --command "DELETE FROM scores WHERE name = 'the name'"
```

## Credits

Country borders: Natural Earth, public domain. US states: US Census Bureau, public domain. Population: Wikidata, CC0. Music: made with Google Gemini. Not affiliated with GeoGuessr.
