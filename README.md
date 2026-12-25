# Saumitra's Personal Chess Coach

A fully offline, single-page chess coaching app built from your Chess.com archive
(12,844 standard games) plus a Stockfish 19 deep tactical audit (150 puzzles from
your own games). No build step, no runtime dependencies — just open it.

## Running it

**Offline (static) — simplest**
Double-click `Open Chess Coach.command` on the Desktop, or open `site/index.html`
in any browser. Everything works except the *live* engine analysis.

**With the live Stockfish 19 engine**
```bash
./start_server.sh            # serves http://localhost:8765
```
This runs `scripts/serve.py` (Python standard library only), which serves the site
**and** exposes a local analysis API backed by `bin/stockfish`. Open
`http://localhost:8765` and a "Live engine" panel appears in the Tactics Lab so you
can analyze any position (eval + principal variation + best-move arrow). Nothing
leaves your machine — the server binds `127.0.0.1` only.

## What's inside

```
site/
  index.html        page shell
  styles.css        all styling (light/dark-safe, responsive, print stylesheet)
  data.js           the analyzed dataset (full archive stats + 150 puzzles)
  vendor/
    minichess.js    self-contained legal-move engine (no CDN) — see below
  chess-ui.js       SVG board renderer + rating charts
  app.js            the app (Overview, per-format analysis, Openings, Tactics Lab)
scripts/
  serve.py          local server + /engine/analyze (live Stockfish)
  analyze_*.py      the offline pipeline that (re)builds data.js
  setup_and_fetch.py
bin/stockfish       Stockfish 19 (macOS) — used by the offline pipeline and live server
data/               raw pulls + analysis JSON (all_games.json is git-ignored; it's large)
```

### minichess.js
A dependency-free chess engine (FEN parsing, legal move generation, castling,
en passant, promotion, check/checkmate, SAN). It was validated against **all 150
puzzle positions** (legality + SAN + full PV playback) and against standard **perft**
counts (start position depths 1–3 and the "Kiwipete" position depths 1–3, all exact).

## Features (what this coach does)

- **Coach's Overview** — strengths, biggest rating leaks, 3-format matrix, mistake
  motifs, and a data-driven 4-week plan. Every figure is read live from `data.js`.
- **Per-format deep dives** (Rapid / Blitz / Bullet) — rating progression, phase
  accuracy, move-quality distribution, castling/length/tilt/time-of-day splits,
  best & worst openings.
- **Openings explorer** — your usual moves and 2-move lines, plus a sortable,
  searchable repertoire table.
- **Tactics & Blunder Lab** — real positions from your games where Stockfish found a
  decisive move or caught a blunder:
  - click **or drag** a piece; legal destinations are shown; promotion chooser
  - accepts any legal move, flags your actual in-game blunder, otherwise nudges you
  - play out the engine line move-by-move after solving
  - spaced-repetition review (Leitner) with persistent progress; Unsolved / Failed /
    Review-due filters; session stats and per-motif accuracy
  - optional live Stockfish 19 analysis when run via `start_server.sh`
- Keyboard-accessible board (arrow keys + Enter), mobile drawer nav, and a
  **Print / Save-as-PDF** report.

## Refreshing the data

To re-run Stockfish over a bigger batch or pull newly played games and rebuild
`site/data.js`:
```bash
python3 scripts/analyze_all_games.py     # see the script headers for options
```

## Version control / GitHub

This folder is a git repo. `bin/` and `data/all_games.json` are git-ignored because
they're large (the Stockfish binary exceeds GitHub's 100 MB file limit); the app runs
entirely from `site/`, which is tracked.

To push to GitHub (once you've created an empty repo there):
```bash
git remote add origin https://github.com/<you>/chess-coach.git
git push -u origin main
```

## Phone app

The site installs as an app on a phone or computer (no app store): open
`saumitraphatak.github.io/chess-coach/site/app.html` and follow the steps
(Safari → Share → Add to Home Screen on iPhone; Chrome → Install app on Android).
Once installed, everything except live player lookups and the local Stockfish
engine works offline.

- `site/manifest.webmanifest`, `site/sw.js`, `site/pwa.js`, `site/app.html`, `site/app-icons/`.
- `site/sw.js` serves pages, scripts and data network-first with an offline
  fallback and saves every file in its `CORE` list on install. If you add a new
  script to `site/index.html`, add it to `CORE` and bump `VERSION`.
