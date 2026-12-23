/*
 * arena.js — "Bot Arena": a watchable tournament between bots modelled on your
 * friends' real chess.com games. Fetches each player's ratings + recent games
 * (client-side), builds an opening book + strength from them (bots.js), then
 * runs a round-robin you watch move-by-move.
 *
 * window.ChessArena.render(rootEl)  — draws the page
 * Pure helpers (testable without a browser): buildBook, scheduleRR, simulate
 */
(function () {
  "use strict";
  const MiniChess = window.MiniChess;
  const Bots = window.ChessBots;
  const ChessUI = window.ChessUI;

  const DEFAULT_LINEUP = ["atharva8896", "thamba_re", "Impregnable_Castle", "oliverQueen100"];
  const STD = { rapid: 1, blitz: 1, bullet: 1 };

  const S = {
    usernames: DEFAULT_LINEUP.slice(),
    profiles: {},        // username(lower) -> profile
    status: {},          // username(lower) -> 'idle'|'loading'|'ok'|'error:<msg>'
    format: "rr",
    botStyle: "like",    // like | equal | chaos
    schedule: [],        // [{w,b}] indices into usernames
    gi: 0,
    match: null,
    standings: {},       // username -> {pts,w,d,l}
    results: [],         // {w,b,result,reason,moves,fen}
    speed: 600,
    running: false,
    timer: null,
    built: false,
    replay: null,        // {moves, idx} when reviewing a finished game
  };

  /* ---------------- chess.com fetch + profile building ---------------- */
  const api = (p) => `https://api.chess.com/pub${p}`;
  const lc = (u) => String(u).trim().toLowerCase();

  async function jget(url) {
    const r = await fetch(url, { headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // Parse SAN move tokens out of a PGN movetext.
  function parsePgnMoves(pgn) {
    if (!pgn) return [];
    let body = pgn.replace(/\[[^\]]*\]/g, " ");        // drop headers
    body = body.replace(/\{[^}]*\}/g, " ");            // drop comments
    body = body.replace(/\$\d+/g, " ");                // NAGs
    body = body.replace(/\d+\s*\.(\.\.)?/g, " ");       // move numbers
    body = body.replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/,""); // result
    return body.split(/\s+/).filter((t) => t && /[a-hKQRBNO]/.test(t));
  }

  // How deep the opening/early-middlegame book goes (plies = half-moves).
  // Deeper = the bot replays the player's OWN moves for more of each game
  // (real move-level mimicry) before the engine takes over. 40 plies = 20 moves,
  // which covers the opening plus the early middlegame where a player's pet lines
  // still recur across games and accumulate into weighted book entries.
  const BOOK_PLIES = 40;

  // Build opening book (the player's own moves, up to BOOK_PLIES) + Style DNA + W/L record + top openings.
  function buildBook(games, username) {
    const me = lc(username);
    const book = {};
    const record = { w: 0, l: 0, d: 0 };
    const openings = {};
    const styleGames = [];
    let used = 0;
    for (const game of games) {
      const tc = game.time_class;
      if (tc && !STD[tc]) continue;
      const white = game.white || {}, black = game.black || {};
      const amWhite = lc(white.username) === me;
      const amBlack = lc(black.username) === me;
      if (!amWhite && !amBlack) continue;
      const myColor = amWhite ? "w" : "b";
      // record
      const myRes = (amWhite ? white.result : black.result);
      let outcome = "loss";
      if (myRes === "win") { record.w++; outcome = "win"; }
      else if (["agreed", "repetition", "stalemate", "insufficient", "timevsinsufficient", "50move"].includes(myRes)) { record.d++; outcome = "draw"; }
      else record.l++;
      // opening name from eco url
      if (game.eco) { const nm = decodeURIComponent(game.eco.split("/").pop() || "").replace(/-/g, " ").replace(/\d.*$/, "").trim(); if (nm) openings[nm] = (openings[nm] || 0) + 1; }
      // book + style sample
      const sans = parsePgnMoves(game.pgn);
      if (!sans.length) continue;
      styleGames.push({ color: myColor === "w" ? "white" : "black", moves: sans, result: outcome });
      const g = new MiniChess();
      for (let i = 0; i < sans.length && i < BOOK_PLIES; i++) {
        const sideToMove = g.turn();
        const keyBefore = Bots.bookKey(g.fen());
        const m = g.moveSan(sans[i]);
        if (!m) break;
        if (sideToMove === myColor) {
          const uci = m.fromName + m.toName + (m.promotion || "");
          (book[keyBefore] = book[keyBefore] || {});
          book[keyBefore][uci] = (book[keyBefore][uci] || 0) + 1;
        }
      }
      used++;
    }
    const topOpenings = Object.entries(openings).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);
    const style = Bots.extractStyle ? Bots.extractStyle(styleGames) : null;
    return { book, record, topOpenings, gamesUsed: used, style };
  }

  async function fetchProfile(username) {
    const key = "cc_arena_v4_" + lc(username); // v4: deeper 40-ply book (stronger mimicry)
    try {
      const cached = JSON.parse(localStorage.getItem(key) || "null");
      if (cached && cached.style && Date.now() - cached._ts < 7 * 864e5) return cached;
    } catch (e) { /* ignore */ }

    const stats = await jget(api(`/player/${lc(username)}/stats`));
    let prof = {};
    try { prof = await jget(api(`/player/${lc(username)}`)); } catch (e) { /* optional */ }
    const ratings = {
      rapid: stats.chess_rapid && stats.chess_rapid.last && stats.chess_rapid.last.rating,
      blitz: stats.chess_blitz && stats.chess_blitz.last && stats.chess_blitz.last.rating,
      bullet: stats.chess_bullet && stats.chess_bullet.last && stats.chess_bullet.last.rating,
    };
    const rating = ratings.rapid || ratings.blitz || ratings.bullet || 1200;

    const arch = await jget(api(`/player/${lc(username)}/games/archives`));
    const urls = (arch.archives || []);
    let games = [];
    // Pull as many recent months as needed for a strong, deep book (~2500 games, all time classes).
    for (let i = urls.length - 1; i >= 0 && games.length < 2500; i--) {
      try { const d = await jget(urls[i]); games = games.concat(d.games || []); } catch (e) { /* skip month */ }
    }
    const { book, record, topOpenings, gamesUsed, style } = buildBook(games, username);
    const profile = {
      username: lc(username), display: prof.name || username, flag: flagFromUrl(prof.country),
      rating, ratings, book, record, topOpenings, gamesUsed, style, _ts: Date.now(),
    };
    try { localStorage.setItem(key, JSON.stringify(profile)); } catch (e) { /* quota */ }
    return profile;
  }

  function flagFromUrl(countryUrl) {
    if (!countryUrl) return "";
    const code = countryUrl.split("/").pop();
    if (!code || code.length !== 2) return "";
    return code.replace(/./g, (c) => String.fromCodePoint(127397 + c.toUpperCase().charCodeAt(0)));
  }

  /* ---------------- tournament scheduling + simulation ---------------- */
  // Double round-robin: each unordered pair plays twice (colours swapped).
  function scheduleRR(n) {
    const s = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { s.push({ w: i, b: j }); s.push({ w: j, b: i }); }
    return s;
  }

  function botFor(profile) {
    if (S.botStyle === "equal") return Bots.makeBot(Object.assign({}, profile, { rating: 1500 }));
    if (S.botStyle === "chaos") { const b = Bots.makeBot(profile); b._style = { depth: 1, blunder: 0.3, temp: 220 }; return b; }
    return Bots.makeBot(profile);
  }

  function emptyStandings() {
    const st = {};
    S.usernames.forEach((u) => (st[lc(u)] = { pts: 0, w: 0, d: 0, l: 0, name: profileName(u) }));
    return st;
  }
  function profileName(u) { const p = S.profiles[lc(u)]; return (p && p.display) || u; }

  function applyResult(st, wUser, bUser, result) {
    const W = st[lc(wUser)], B = st[lc(bUser)];
    if (result === "1-0") { W.pts += 1; W.w++; B.l++; }
    else if (result === "0-1") { B.pts += 1; B.w++; W.l++; }
    else { W.pts += 0.5; B.pts += 0.5; W.d++; B.d++; }
  }

  // Fast, no-animation simulation of the whole schedule — used for "skip to results" and tests.
  function simulate(profiles, usernames, style) {
    const saveStyle = S.botStyle; if (style) S.botStyle = style;
    const sched = scheduleRR(usernames.length);
    const st = {}; usernames.forEach((u) => (st[lc(u)] = { pts: 0, w: 0, d: 0, l: 0, name: (profiles[lc(u)] && profiles[lc(u)].display) || u }));
    const games = [];
    for (const pair of sched) {
      const wU = usernames[pair.w], bU = usernames[pair.b];
      const m = Bots.newGame(botFor(profiles[lc(wU)]), botFor(profiles[lc(bU)]), { maxPlies: 160 });
      const r = m.playToEnd();
      applyResult(st, wU, bU, r.result);
      games.push({ w: wU, b: bU, result: r.result, reason: r.reason, plies: r.moves.length });
    }
    S.botStyle = saveStyle;
    const table = Object.entries(st).map(([u, v]) => Object.assign({ user: u }, v)).sort((a, b) => b.pts - a.pts);
    return { table, games };
  }

  function clearGhostIds(oldIds, newGhosts, isDefault) {
    const oldSet = new Set((oldIds || []).map(lc));
    oldSet.forEach((id) => {
      delete S.profiles[id];
      delete S.status[id];
    });
    stopTimer();
    S.running = false;
    S.match = null;
    S.gi = 0;
    S.results = [];
    if (!isDefault && Array.isArray(newGhosts) && newGhosts.length >= 2) {
      // Populate Bot Arena directly with the active user's Ghost Bots
      const ids = [];
      newGhosts.forEach((g) => {
        const key = lc(g.id || g.username || g.name);
        if (!key) return;
        ids.push(key);
        S.profiles[key] = Object.assign({}, g, { username: key });
        S.status[key] = "ok";
      });
      S.usernames = ids;
      S.schedule = scheduleRR(S.usernames.length);
      S.standings = emptyStandings();
      S.built = true;
    } else if (isDefault) {
      S.usernames = DEFAULT_LINEUP.slice();
      S.built = false;
      S.schedule = [];
      S.standings = {};
    } else {
      const usingOld = S.usernames.some((u) => oldSet.has(lc(u)));
      if (usingOld) {
        S.usernames = DEFAULT_LINEUP.slice();
        S.built = false;
      }
    }
    if (P.user && (oldSet.has(lc(P.user)) || !S.profiles[lc(P.user)])) {
      P.user = ""; P.profile = null; P.bot = null; P.game = null;
      P.moves = []; P.sel = null; P.dests = []; P.lastMove = null;
      P.over = false; P.result = null; P.reason = null; P.pendingPromo = null;
      P.thinking = false; P.status = ""; P.error = ""; P.lastReason = null;
      P.recentKeys = []; P.bookHits = 0; P.styleHits = 0;
    }
  }

  window.ChessArena = {
    render, renderPlay, buildBook, scheduleRR, simulate, parsePgnMoves,
    clearGhostIds,
    _state: S,
  };

  /* ---------------- UI ---------------- */
  let ROOT = null;
  function render(root) {
    ROOT = root;
    const anyLoading = Object.values(S.status).some((s) => s === "loading");
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🏟️ Bot Arena — Friends' Tournament</h1>
          <p class="page-subtitle">Bots modelled on your friends' real Chess.com games (their openings + strength from their rating) play a round-robin you can watch. Add usernames, build the bots, then start.</p>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2 class="card-title">Lineup</h2>
          <div class="seg-group" id="arena-style">
            ${[["like", "Play like them"], ["equal", "Equal strength"], ["chaos", "Chaos"]].map(([k, l]) => `<button class="seg-btn ${S.botStyle === k ? "active" : ""}" data-style="${k}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="arena-chips" id="arena-chips">
          ${S.usernames.map((u, i) => {
            const stt = S.status[lc(u)] || "idle";
            const badge = stt === "ok" ? "✅" : stt === "loading" ? "⏳" : stt && stt.startsWith("error") ? "⚠️" : "";
            return `<span class="arena-chip ${stt.startsWith("error") ? "err" : ""}">${badge} ${esc(u)} <button class="chip-x" data-rm="${i}" title="Remove">×</button></span>`;
          }).join("")}
        </div>
        <div class="arena-add">
          <input class="input-search" id="arena-input" placeholder="Add a chess.com username…" />
          <button class="btn" id="arena-add-btn">Add</button>
          <button class="btn primary" id="arena-build" ${anyLoading ? "disabled" : ""}>${anyLoading ? "Fetching…" : "Build bots"}</button>
        </div>
        <p class="card-note" style="margin-top:8px">Needs internet the first time (data is fetched from Chess.com and cached). 2–8 players.</p>
        ${Object.values(S.status).some((s) => s && s.startsWith("error")) ? `<p class="card-note" style="color:var(--rose)">Some usernames couldn't be fetched — check spelling, or that the profile is public.</p>` : ""}
      </div>

      ${S.built ? botCardsHTML() : ""}
      ${S.built ? tournamentHTML() : ""}
    `;
    wire();
  }

  function botCardsHTML() {
    return `<div class="grid-3" id="arena-cards">${S.usernames.map((u) => {
      const p = S.profiles[lc(u)];
      if (!p) return "";
      const tier = Bots.strengthFor(p.rating);
      const star = tier.depth >= 3 ? "★★★★" : tier.depth >= 2 && tier.blunder <= 0.05 ? "★★★" : tier.depth >= 2 ? "★★" : "★";
      const archetype = (p.style && p.style.archetype) || "Balanced Tactician";
      const pills = Bots.describeStyle ? Bots.describeStyle(p.style) : [];
      const bookSize = p.book ? Object.keys(p.book).length : 0;
      return `
        <div class="fmt-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <strong>${p.flag ? p.flag + " " : ""}${esc(p.display)}</strong>
            <span class="tag info">${p.rating}</span>
          </div>
          <div class="card-note">@${esc(p.username)} • ${p.record.w}W/${p.record.l}L/${p.record.d}D · ${p.gamesUsed} games</div>
          <div style="margin:6px 0;font-size:12px;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <span class="tag warn">🎭 ${esc(archetype)}</span>
            <span style="color:var(--text-muted)">${star} • ${bookSize} book pos</span>
          </div>
          ${pills.length ? `<div class="style-pills" style="margin-bottom:6px">${pills.slice(0, 3).map((t) => `<span class="style-pill">${esc(t.label)}</span>`).join("")}</div>` : ""}
          <div style="font-size:12px;color:var(--text-muted)">${(p.topOpenings || []).slice(0, 3).map(esc).join(" • ") || "—"}</div>
        </div>`;
    }).join("")}</div>`;
  }

  function tournamentHTML() {
    const champ = tournamentDone() ? [...Object.values(S.standings)].sort((a, b) => b.pts - a.pts)[0] : null;
    const cur = S.schedule[S.gi];
    return `
      <div class="grid-2" style="align-items:start">
        <div class="card board-shell">
          <div class="board-top-bar">
            ${cur ? `<span><strong>${esc(profileName(S.usernames[cur.w]))}</strong> (W) vs <strong>${esc(profileName(S.usernames[cur.b]))}</strong> (B)</span>` : `<span>Tournament</span>`}
            <span class="tag info">Game ${Math.min(S.gi + 1, S.schedule.length)}/${S.schedule.length}</span>
          </div>
          <div id="arena-board"></div>
          <div class="arena-controls">
            ${!S.running
              ? `<button class="btn primary" id="arena-start">${S.gi === 0 && S.results.length === 0 ? "▶ Start" : "▶ Resume"}</button>`
              : `<button class="btn" id="arena-pause">⏸ Pause</button>`}
            <button class="btn tiny" id="arena-skipgame">Skip game</button>
            <button class="btn tiny" id="arena-skipall">Skip to results</button>
            <button class="btn tiny" id="arena-reset">Reset</button>
            <label class="arena-speed">Speed
              <input type="range" id="arena-speed" min="80" max="1200" step="40" value="${1280 - S.speed}">
            </label>
          </div>
          <div class="arena-movelist mono" id="arena-moves"></div>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">${champ ? "🏆 Champion: " + esc(champ.name) : "Standings"}</h2></div>
          <div class="table-wrap"><table><thead><tr><th>#</th><th>Player</th><th>Pts</th><th>W</th><th>D</th><th>L</th></tr></thead>
            <tbody>${[...Object.values(S.standings)].sort((a, b) => b.pts - a.pts).map((r, i) => `
              <tr><td>${i + 1}</td><td>${esc(r.name)}</td><td><strong>${r.pts}</strong></td><td>${r.w}</td><td>${r.d}</td><td>${r.l}</td></tr>`).join("")}</tbody></table></div>
          <div style="margin-top:14px;font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Results</div>
          <div class="arena-results">${S.results.map((g, i) => `
            <button class="arena-result" data-replay="${i}">
              ${esc(profileName(g.w))} <span class="mono">${g.result}</span> ${esc(profileName(g.b))}
              <span style="color:var(--text-dim)"> · ${esc(g.reason)}</span>
            </button>`).join("") || `<span class="card-note">No games played yet.</span>`}</div>
        </div>
      </div>`;
  }

  function tournamentDone() { return S.results.length >= S.schedule.length && S.schedule.length > 0; }

  function drawBoard(fen, lastMove, flip) {
    const el = document.getElementById("arena-board");
    if (el && ChessUI) ChessUI.renderBoard(el, { fen: fen || new MiniChess().fen(), flipped: !!flip, lastMove: lastMove || null, interactive: false });
  }

  function renderMoves(moves) {
    const el = document.getElementById("arena-moves");
    if (!el) return;
    let html = "";
    for (let i = 0; i < moves.length; i += 2) {
      html += `<span class="mv">${Math.floor(i / 2) + 1}.</span> ${esc(moves[i].san)} ${moves[i + 1] ? esc(moves[i + 1].san) : ""} `;
    }
    el.innerHTML = html;
    el.scrollTop = el.scrollHeight;
  }

  function startMatch() {
    const cur = S.schedule[S.gi];
    if (!cur) return;
    const wU = S.usernames[cur.w], bU = S.usernames[cur.b];
    S.match = Bots.newGame(botFor(S.profiles[lc(wU)]), botFor(S.profiles[lc(bU)]), { maxPlies: 180 });
    const flip = false;
    drawBoard(S.match.fen(), null, flip);
    renderMoves([]);
  }

  function tick() {
    if (!S.running || !S.match) return;
    const mv = S.match.step();
    const last = mv ? { from: mv.uci.slice(0, 2), to: mv.uci.slice(2, 4) } : null;
    drawBoard(S.match.fen(), last, false);
    renderMoves(S.match.moves);
    if (S.match.over) {
      const cur = S.schedule[S.gi];
      recordFinished(cur, S.match);
      S.gi++;
      if (S.gi >= S.schedule.length) { S.running = false; render(ROOT); return; }
      render(ROOT); // refresh standings
      startMatch();
      S.timer = setTimeout(tick, Math.max(400, S.speed));
    } else {
      S.timer = setTimeout(tick, S.speed);
    }
  }

  function recordFinished(cur, match) {
    const wU = S.usernames[cur.w], bU = S.usernames[cur.b];
    applyResult(S.standings, wU, bU, match.result);
    S.results.push({ w: wU, b: bU, result: match.result, reason: match.reason, moves: match.moves.slice() });
  }

  function skipCurrentGame() {
    if (!S.match) startMatch();
    S.match.playToEnd();
    const cur = S.schedule[S.gi];
    recordFinished(cur, S.match);
    S.gi++;
    S.match = null;
    if (S.gi < S.schedule.length) startMatch();
    render(ROOT);
  }

  function skipAll() {
    stopTimer(); S.running = false;
    while (S.gi < S.schedule.length) {
      if (!S.match) startMatch();
      S.match.playToEnd();
      recordFinished(S.schedule[S.gi], S.match);
      S.gi++; S.match = null;
    }
    render(ROOT);
  }

  function stopTimer() { if (S.timer) { clearTimeout(S.timer); S.timer = null; } }

  function resetTournament() {
    stopTimer();
    S.running = false; S.gi = 0; S.match = null; S.results = [];
    S.schedule = scheduleRR(S.usernames.length);
    S.standings = emptyStandings();
    render(ROOT);
  }

  async function buildBots() {
    S.built = false;
    for (const u of S.usernames) S.status[lc(u)] = S.profiles[lc(u)] ? "ok" : "loading";
    render(ROOT);
    await Promise.all(S.usernames.map(async (u) => {
      if (S.profiles[lc(u)]) { S.status[lc(u)] = "ok"; return; }
      try { S.profiles[lc(u)] = await fetchProfile(u); S.status[lc(u)] = "ok"; }
      catch (e) { S.status[lc(u)] = "error:" + (e.message || "failed"); }
    }));
    const ok = S.usernames.filter((u) => S.profiles[lc(u)]);
    if (ok.length >= 2) {
      S.usernames = ok;               // drop unfetchable players
      S.schedule = scheduleRR(S.usernames.length);
      S.standings = emptyStandings();
      S.built = true; S.gi = 0; S.results = [];
    }
    render(ROOT);
  }

  function wire() {
    const el = (id) => document.getElementById(id);
    ROOT.querySelectorAll("#arena-style .seg-btn").forEach((b) => b.addEventListener("click", () => { S.botStyle = b.dataset.style; if (S.built) resetTournament(); else render(ROOT); }));
    ROOT.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
      const i = +b.dataset.rm; const u = S.usernames[i];
      S.usernames.splice(i, 1); delete S.status[lc(u)]; S.built = false; render(ROOT);
    }));
    const addBtn = el("arena-add-btn"), input = el("arena-input");
    const doAdd = () => { const v = input.value.trim(); if (v && S.usernames.length < 8 && !S.usernames.some((x) => lc(x) === lc(v))) { S.usernames.push(v); S.built = false; render(ROOT); } };
    if (addBtn) addBtn.addEventListener("click", doAdd);
    if (input) input.addEventListener("keydown", (e) => { if (e.key === "Enter") doAdd(); });
    const build = el("arena-build"); if (build) build.addEventListener("click", buildBots);

    const start = el("arena-start"); if (start) start.addEventListener("click", () => { S.running = true; if (!S.match) startMatch(); render(ROOT); stopTimer(); S.timer = setTimeout(tick, S.speed); });
    const pause = el("arena-pause"); if (pause) pause.addEventListener("click", () => { S.running = false; stopTimer(); render(ROOT); });
    const sg = el("arena-skipgame"); if (sg) sg.addEventListener("click", () => { S.running = false; stopTimer(); skipCurrentGame(); });
    const sa = el("arena-skipall"); if (sa) sa.addEventListener("click", skipAll);
    const rs = el("arena-reset"); if (rs) rs.addEventListener("click", resetTournament);
    const sp = el("arena-speed"); if (sp) sp.addEventListener("input", (e) => { S.speed = 1280 - (+e.target.value); if (S.running) { stopTimer(); S.timer = setTimeout(tick, S.speed); } });

    // draw current board state if a match is in progress / finished
    if (S.built && (S.match || S.results.length)) {
      if (S.match) { drawBoard(S.match.fen(), null, false); renderMoves(S.match.moves); }
      else drawBoard(new MiniChess().fen(), null, false);
    }

    ROOT.querySelectorAll("[data-replay]").forEach((b) => b.addEventListener("click", () => openReplay(+b.dataset.replay)));
  }

  // Simple replay: step a finished game's moves on the board.
  function openReplay(i) {
    const g = S.results[i]; if (!g) return;
    stopTimer(); S.running = false;
    let idx = 0; const mc = new MiniChess();
    const el = document.getElementById("arena-board");
    const play = () => {
      if (idx >= g.moves.length) return;
      const mv = g.moves[idx++]; mc.move(mv.uci);
      if (el) ChessUI.renderBoard(el, { fen: mc.fen(), interactive: false, lastMove: { from: mv.uci.slice(0, 2), to: mv.uci.slice(2, 4) } });
      setTimeout(play, 350);
    };
    play();
  }

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  /* ======================= PLAY A FRIEND'S BOT ======================= */
  const P = { user: "", myColor: "w", profile: null, bot: null, game: null, sel: null, dests: [], moves: [], lastMove: null, over: false, result: null, reason: null, pendingPromo: null, thinking: false, status: "", error: "", lastReason: null, recentKeys: [], bookHits: 0, styleHits: 0 };
  let PROOT = null;

  function renderPlay(root) {
    PROOT = root;
    const built = Object.keys(S.profiles);
    const active = !!P.game;
    const isHumanTurn = active && !P.over && !P.thinking && P.game.turn() === P.myColor;
    const botName = P.profile ? (P.profile.display || P.profile.username) : "bot";
    const archetype = (P.profile && P.profile.style && P.profile.style.archetype) || "Balanced Tactician";
    const stylePills = (P.profile && Bots.describeStyle) ? Bots.describeStyle(P.profile.style) : [];
    const cap = active && ChessUI && ChessUI.materialDiff ? ChessUI.materialDiff(P.game.fen()) : null;
    const flipped = P.myColor === "b";
    const topCapHtml = cap && ChessUI.renderCapturedHtml ? (flipped ? ChessUI.renderCapturedHtml(cap.byBlack, cap.blackAdv) : ChessUI.renderCapturedHtml(cap.byWhite, cap.whiteAdv)) : "";
    const botCapHtml = cap && ChessUI.renderCapturedHtml ? (flipped ? ChessUI.renderCapturedHtml(cap.byWhite, cap.whiteAdv) : ChessUI.renderCapturedHtml(cap.byBlack, cap.blackAdv)) : "";

    let statusHtml = "";
    if (active) {
      if (P.over) {
        const msg = P.result === "win" ? `🎉 You beat <strong>${esc(botName)}</strong>'s bot!`
          : P.result === "loss" ? `😤 <strong>${esc(botName)}</strong>'s bot won (${esc(P.reason)}).`
          : `🤝 Draw against <strong>${esc(botName)}</strong>'s bot (${esc(P.reason)}).`;
        statusHtml = `<div class="feedback-box ${P.result === "win" ? "success" : P.result === "loss" ? "error" : "info"}">${msg}</div>`;
      } else if (P.thinking) statusHtml = `<div class="feedback-box info"><strong>${esc(botName)}</strong>'s bot is thinking…</div>`;
      else statusHtml = `<div class="feedback-box">Your move (${P.myColor === "w" ? "White" : "Black"}).</div>`;
    }

    let teleHtml = "";
    if (active && P.lastReason) {
      const r = P.lastReason;
      const icon = r.source === "book" ? "📖" : r.source === "style" ? "🎭" : r.source === "slip" ? "💨" : "⚔️";
      const label = r.source === "book" ? "Real Opening Book" : r.source === "style" ? "Style Impersonation" : r.source === "slip" ? "Human Slip" : "Tactical Calculation";
      const cls = r.source === "book" ? "good" : r.source === "style" ? "warn" : r.source === "slip" ? "bad" : "info";
      teleHtml = `<div class="telemetry-badge"><span class="tag ${cls}">${icon} ${label}</span> <span style="color:var(--text-muted)">${esc(r.detail || "")}</span></div>`;
    }

    root.innerHTML = `
      <div class="page-header"><div>
        <h1 class="page-title">♟️ Play a Friend's Bot</h1>
        <p class="page-subtitle">Face a bot modelled on a friend's real Chess.com games — their opening book, Style DNA (aggression, castling, trade appetite), and rating strength.</p>
      </div></div>

      <div class="card">
        <div class="card-header"><h2 class="card-title">Choose your opponent</h2></div>
        ${built.length ? `<div class="arena-chips">${built.map((u) => `<button class="arena-chip ${P.user === u ? "sel" : ""}" data-opp="${esc(u)}">${esc((S.profiles[u].display) || u)} <span style="color:var(--text-dim)">${S.profiles[u].rating}</span></button>`).join("")}</div>` : `<p class="card-note">Tip: build bots in the <strong>Bot Arena</strong> tab first, or type a username below.</p>`}
        <div class="arena-add">
          <input class="input-search" id="play-input" placeholder="…or a chess.com username" value="${esc(P.user)}" />
          <div class="seg-group" id="play-color">
            <button class="seg-btn ${P.myColor === "w" ? "active" : ""}" data-col="w">I play White</button>
            <button class="seg-btn ${P.myColor === "b" ? "active" : ""}" data-col="b">I play Black</button>
          </div>
          <button class="btn primary" id="play-start" ${P.thinking ? "disabled" : ""}>${P.status === "loading" ? "Loading…" : "Play"}</button>
        </div>
        ${P.error ? `<p class="card-note" style="color:var(--rose)">${esc(P.error)}</p>` : ""}
      </div>

      ${active ? `
        <div class="grid-2" style="align-items:start">
          <div class="card board-shell">
            <div class="board-top-bar">
              <span><strong>${esc(botName)}</strong>'s bot ${P.profile ? "(" + P.profile.rating + ")" : ""}</span>
              <span class="cap-strip">${topCapHtml}</span>
            </div>
            <div id="play-board"></div>
            <div class="board-bottom-bar">
              <span><strong>You</strong> (${P.myColor === "w" ? "White" : "Black"})</span>
              <span class="cap-strip">${botCapHtml}</span>
            </div>
            <div class="arena-controls">
              <button class="btn" id="play-new">New game</button>
              <button class="btn tiny" id="play-flip">⇅ Flip</button>
              ${!P.over ? `<button class="btn tiny" id="play-resign">Resign</button>` : ""}
            </div>
          </div>
          <div class="card">
            ${statusHtml}
            ${teleHtml}
            ${P.profile ? `
              <div class="style-dna-mini">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                  <span style="font-size:12px;font-weight:700;color:var(--amber)">🎭 ${esc(archetype)}</span>
                  <span class="card-note">📖 ${P.bookHits} book · 🎭 ${P.styleHits} style</span>
                </div>
                <div class="style-pills">${stylePills.map((t) => `<span class="style-pill">${esc(t.label)}</span>`).join("")}</div>
              </div>` : ""}
            ${P.pendingPromo ? `<div class="feedback-box info"><strong>Promote to:</strong><div class="promo-row">${["q", "r", "b", "n"].map((pp) => `<button class="btn promo-btn" data-promo="${pp}">${({ q: "♛ Queen", r: "♜ Rook", b: "♝ Bishop", n: "♞ Knight" }[pp])}</button>`).join("")}</div></div>` : ""}
            <div style="margin-top:10px;font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Moves</div>
            <div class="arena-movelist mono" id="play-moves"></div>
          </div>
        </div>` : ""}
    `;
    wirePlay(isHumanTurn);
  }

  function startPlay() {
    const name = (document.getElementById("play-input").value || P.user || "").trim();
    if (!name) { P.error = "Enter or pick a username."; return renderPlay(PROOT); }
    P.error = ""; P.status = "loading"; renderPlay(PROOT);
    const go = (profile) => {
      P.profile = profile; P.bot = botFor(profile); P.user = profile.username;
      P.game = new MiniChess(); P.moves = []; P.sel = null; P.dests = []; P.lastMove = null;
      P.over = false; P.result = null; P.reason = null; P.pendingPromo = null; P.thinking = false; P.status = "";
      P.lastReason = null; P.recentKeys = [Bots.bookKey(P.game.fen())]; P.bookHits = 0; P.styleHits = 0;
      renderPlay(PROOT);
      if (P.game.turn() !== P.myColor) { P.thinking = true; renderPlay(PROOT); setTimeout(botReply, 350); }
    };
    if (S.profiles[lc(name)]) return go(S.profiles[lc(name)]);
    fetchProfile(name).then(go).catch((e) => { P.status = ""; P.error = "Couldn't load '" + name + "' (" + (e.message || "failed") + "). Check spelling / public profile."; renderPlay(PROOT); });
  }

  function playHumanMove(from, to) {
    const g = P.game;
    if (!g.isLegal(from, to)) { P.sel = null; P.dests = []; return renderPlay(PROOT); }
    const piece = g.get(from);
    if (piece && piece.toUpperCase() === "P" && (to[1] === "8" || to[1] === "1")) { P.pendingPromo = { from, to }; return renderPlay(PROOT); }
    applyHuman(from, to, null);
  }

  function applyHuman(from, to, promo) {
    const applied = P.game.move(from + to + (promo || ""));
    const san = applied ? applied.san : from + to;
    P.moves.push({ san, uci: from + to + (promo || "") });
    P.recentKeys.push(Bots.bookKey(P.game.fen()));
    P.lastMove = { from, to }; P.sel = null; P.dests = []; P.pendingPromo = null;
    if (ChessUI && ChessUI.playSound) ChessUI.playSound(ChessUI.soundForSan(san));
    if (checkOver()) return renderPlay(PROOT);
    P.thinking = true; renderPlay(PROOT);
    setTimeout(botReply, 350);
  }

  function botReply() {
    if (P.over || !P.game) return;
    const mv = window.ChessBots.chooseMove(P.game, P.bot, { recentKeys: P.recentKeys });
    if (!mv) { checkOver(); P.thinking = false; return renderPlay(PROOT); }
    const applied = P.game.move(mv);
    const san = applied ? applied.san : "";
    P.moves.push({ san, uci: mv.from + mv.to + (mv.promotion || "") });
    P.recentKeys.push(Bots.bookKey(P.game.fen()));
    P.lastMove = { from: mv.from, to: mv.to }; P.thinking = false;
    P.lastReason = { source: mv.source || "tactic", detail: mv.detail || "" };
    if (mv.source === "book") P.bookHits++;
    if (mv.source === "style") P.styleHits++;
    if (ChessUI && ChessUI.playSound) ChessUI.playSound(ChessUI.soundForSan(san));
    checkOver(); renderPlay(PROOT);
  }

  function checkOver() {
    const g = P.game;
    if (g.isCheckmate()) { P.over = true; P.reason = "checkmate"; P.result = g.turn() === P.myColor ? "loss" : "win"; return true; }
    if (g.isStalemate()) { P.over = true; P.reason = "stalemate"; P.result = "draw"; return true; }
    if (g.halfmove >= 100) { P.over = true; P.reason = "50-move rule"; P.result = "draw"; return true; }
    return false;
  }

  function wirePlay(isHumanTurn) {
    const el = (id) => document.getElementById(id);
    PROOT.querySelectorAll("[data-opp]").forEach((b) => b.addEventListener("click", () => { P.user = b.dataset.opp; renderPlay(PROOT); }));
    PROOT.querySelectorAll("#play-color .seg-btn").forEach((b) => b.addEventListener("click", () => { P.myColor = b.dataset.col; renderPlay(PROOT); }));
    const inp = el("play-input"); if (inp) inp.addEventListener("keydown", (e) => { if (e.key === "Enter") startPlay(); });
    const start = el("play-start"); if (start) start.addEventListener("click", startPlay);
    const ng = el("play-new"); if (ng) ng.addEventListener("click", startPlay);
    const flip = el("play-flip"); if (flip) flip.addEventListener("click", () => { P.myColor = P.myColor === "w" ? "b" : "w"; renderPlay(PROOT); });
    const resign = el("play-resign"); if (resign) resign.addEventListener("click", () => { P.over = true; P.result = "loss"; P.reason = "you resigned"; renderPlay(PROOT); });
    PROOT.querySelectorAll(".promo-btn").forEach((b) => b.addEventListener("click", () => { const pend = P.pendingPromo; if (pend) applyHuman(pend.from, pend.to, b.dataset.promo); }));

    if (!P.game) return;
    renderPlayMoves();
    const boardEl = el("play-board");
    if (boardEl) ChessUI.renderBoard(boardEl, {
      fen: P.game.fen(), flipped: P.myColor === "b",
      selectedSq: P.sel, legalDests: P.dests, lastMove: P.lastMove,
      interactive: true,
      onSquareClick: (sq, piece) => {
        if (!isHumanTurn || P.pendingPromo) return;
        const mine = piece && piece.startsWith(P.myColor);
        if (!P.sel) { if (mine) { P.sel = sq; P.dests = P.game.legalDestinations(sq).map((d) => d.to); renderPlay(PROOT); } return; }
        if (sq === P.sel) { P.sel = null; P.dests = []; return renderPlay(PROOT); }
        if (mine) { P.sel = sq; P.dests = P.game.legalDestinations(sq).map((d) => d.to); return renderPlay(PROOT); }
        playHumanMove(P.sel, sq);
      },
      onMove: (from, to) => { if (!isHumanTurn || P.pendingPromo) return; const pc = P.game.get(from); if (pc && pc.startsWith(P.myColor)) playHumanMove(from, to); },
    });
  }

  function renderPlayMoves() {
    const el = document.getElementById("play-moves"); if (!el) return;
    let html = "";
    for (let i = 0; i < P.moves.length; i += 2) html += `<span class="mv">${Math.floor(i / 2) + 1}.</span> ${esc(P.moves[i].san)} ${P.moves[i + 1] ? esc(P.moves[i + 1].san) : ""} `;
    el.innerHTML = html; el.scrollTop = el.scrollHeight;
  }
})();
