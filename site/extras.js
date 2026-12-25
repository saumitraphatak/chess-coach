var safeStore = window.safeStore || (window.safeStore = (function () { try { var s = window.localStorage; s.getItem('x'); return s; } catch (e) { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; } })());
/*
 * extras.js — 5 creative pages powered by window.CHESS_EXTRAS (extras-data.js):
 *   1. Play Your Own Ghost (2021 / 2023 / Peak 2025 / 2026 Saumitra bots + Bot Arena hook)
 *   2. Find Your Own Brilliance (36 Stockfish-verified winning shots from your own victories)
 *   3. Chess DNA & 8x8 Board Heatmaps (6-axis SVG radar + interactive spatial heatmaps)
 *   4. Rivals & Nemesis Board (head-to-head stats + inline rivalry game replay)
 *   5. Career Wrapped (2020-2026 & All-Time year-in-review + embedded signature win replay)
 */
(function () {
  "use strict";

  const MiniChess = window.MiniChess;
  const Bots = window.ChessBots;
  const ChessUI = window.ChessUI;
  const getX = () => window.CHESS_EXTRAS || {};
  const getUser = () => (window.CHESS_DATA && window.CHESS_DATA.full && window.CHESS_DATA.full.username) || "saumitraphatak";
  const platLabel = () => ((window.CHESS_DATA && window.CHESS_DATA.full && window.CHESS_DATA.full.platform === "lichess") ? "Lichess" : "Chess.com");

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function scoreClass(rate) {
    if (rate >= 55) return "good";
    if (rate >= 48) return "info";
    if (rate >= 42) return "warn";
    return "bad";
  }

  // Register Ghost Bots into ChessArena so they also appear in Play a Bot & Bot Arena
  let _registeredGhostIds = [];
  function registerGhosts() {
    const X = getX();
    const newGhosts = Array.isArray(X.ghosts) ? X.ghosts : [];
    const newIds = newGhosts.map((gh) => gh.id);
    const isDefault = !(window.CHESS_DATA && window.CHESS_DATA.stockfish && window.CHESS_DATA.stockfish.browser_mode);
    const profileObjs = newGhosts.map((gh) => ({
      username: gh.id,
      display: gh.name,
      flag: "👻",
      rating: gh.rating,
      ratings: { rapid: gh.rating },
      book: gh.book,
      record: gh.record,
      topOpenings: gh.topOpenings,
      gamesUsed: gh.gamesUsed,
      params: gh.params,
      style: gh.style,
      _ts: Date.now(),
    }));
    if (window.ChessArena && window.ChessArena._state) {
      if (window.ChessArena.clearGhostIds) {
        window.ChessArena.clearGhostIds(_registeredGhostIds, profileObjs, isDefault);
      }
      const st = window.ChessArena._state;
      profileObjs.forEach((p) => {
        st.profiles[p.username] = p;
        st.status[p.username] = "ok";
      });
      _registeredGhostIds = newIds;
    }
  }
  registerGhosts();

  // Shared stop-timers hook called by app.js on navigation
  let rivalTimer = null;
  let wrapTimer = null;
  function stopTimers() {
    if (rivalTimer) { clearTimeout(rivalTimer); rivalTimer = null; }
    if (wrapTimer) { clearTimeout(wrapTimer); wrapTimer = null; }
    rivalState.playing = false;
    wrapState.playing = false;
  }

  function buildPositions(moves) {
    const g = new MiniChess();
    const pos = [{ fen: g.fen(), lastMove: null }];
    for (const san of (moves || [])) {
      const m = g.moveSan(san);
      if (!m) break;
      pos.push({ fen: g.fen(), lastMove: { from: m.fromName, to: m.toName } });
    }
    return pos;
  }

  /* ==================== 1. PLAY YOUR OWN GHOST ==================== */
  const ghostState = {
    selectedId: "",
    myColor: "w",
    game: null,
    bot: null,
    ghostObj: null,
    sel: null,
    dests: [],
    moves: [],
    lastMove: null,
    over: false,
    result: null,
    reason: null,
    pendingPromo: null,
    thinking: false,
    lastBotMeta: null,
    recentKeys: [],
    bookHits: 0,
    styleHits: 0,
  };

  function renderGhostPage(root, navigateFn) {
    const ghosts = getX().ghosts || [];
    if (!ghostState.selectedId && ghosts.length) ghostState.selectedId = (ghosts[2] || ghosts[0]).id;
    const active = !!ghostState.game;
    const gh = ghostState.ghostObj || ghosts.find((g) => g.id === ghostState.selectedId) || ghosts[0];
    const isHumanTurn = active && !ghostState.over && !ghostState.thinking && ghostState.game.turn() === ghostState.myColor;
    const ghStyle = gh && gh.style ? gh.style : (Bots.defaultStyle ? Bots.defaultStyle() : null);
    const ghPills = ghStyle && Bots.describeStyle ? Bots.describeStyle(ghStyle) : [];

    const mat = active && ChessUI.materialDiff ? ChessUI.materialDiff(ghostState.game.fen()) : null;
    const ghostIsW = ghostState.myColor === "b";
    const ghostCapHtml = mat ? ChessUI.renderCapturedHtml(ghostIsW ? mat.capturedByWhite : mat.capturedByBlack, ghostIsW ? mat.whiteAdv : mat.blackAdv) : "";
    const myCapHtml = mat ? ChessUI.renderCapturedHtml(ghostIsW ? mat.capturedByBlack : mat.capturedByWhite, ghostIsW ? mat.blackAdv : mat.whiteAdv) : "";

    let statusHtml = "";
    if (active) {
      if (ghostState.over) {
        const msg = ghostState.result === "win"
          ? `🎉 You defeated <strong>${esc(gh.name)}</strong> (${esc(ghostState.reason)})!`
          : ghostState.result === "loss"
            ? `👻 <strong>${esc(gh.name)}</strong> got you (${esc(ghostState.reason)})!`
            : `🤝 Draw against <strong>${esc(gh.name)}</strong> (${esc(ghostState.reason)}).`;
        statusHtml = `<div class="feedback-box ${ghostState.result === "win" ? "success" : ghostState.result === "loss" ? "error" : "info"}">${msg}</div>`;
      } else if (ghostState.thinking) {
        statusHtml = `<div class="feedback-box info">👻 <strong>${esc(gh.name)}</strong> is thinking…</div>`;
      } else if (ghostState.lastBotMeta) {
        const m = ghostState.lastBotMeta;
        const badge = m.source === "book" ? `📖 Real ${gh.year} Book` : m.source === "style" ? "🎭 Style Impersonation" : m.source === "slip" ? "💨 Human Slip" : "⚔️ Tactical Calculation";
        statusHtml = `<div class="feedback-box ${m.source === "book" ? "success" : "info"}"><strong>${badge}</strong> — <span class="mono">${esc(m.san)}</span>: ${esc(m.detail || "")}</div>`;
      } else {
        statusHtml = `<div class="feedback-box">Your turn (${ghostState.myColor === "w" ? "White" : "Black"}) against <strong>${esc(gh.name)}</strong>.</div>`;
      }
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">👻 Play Your Own Ghost</h1>
          <p class="page-subtitle">
            Face era-specific bots built from <strong>your deep ${platLabel()} opening books, Style DNA (aggression, castling, trade appetite), &amp; Elo-calibrated calculation</strong>${ghosts.length ? ` (${ghosts[0].year}${ghosts.length > 1 ? `–${ghosts[ghosts.length - 1].year}` : ""})` : ""}.
          </p>
        </div>
        <button class="btn amber" id="gh-arena-pit">🏟️ Pit All ${ghosts.length} Ghosts in Bot Arena →</button>
      </div>

      <div class="ghost-grid">
        ${ghosts.map((g) => {
          const isSel = gh && g.id === gh.id;
          const st = g.style || null;
          return `
            <button class="ghost-card ${isSel ? "active" : ""}" data-gh="${esc(g.id)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                <span style="font-weight:700;font-size:15px">👻 ${esc(g.name)}</span>
                <span class="tag ${g.rating >= 2000 ? "good" : g.rating >= 1750 ? "info" : "warn"}">${g.rating}</span>
              </div>
              <div style="font-size:12px;color:var(--amber);font-weight:600;margin-bottom:4px">${esc(g.era)} • ${g.gamesUsed.toLocaleString()} games${st ? ` • ${esc(st.archetype)}` : ""}</div>
              <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px;line-height:1.4">${esc(g.tagline)}</div>
              <div style="font-size:11.5px;color:var(--text-dim)">📖 ${g.bookPositions} book positions • ${g.topOpenings.slice(0, 2).map(esc).join(", ")}</div>
            </button>
          `;
        }).join("")}
      </div>

      <div class="card" style="padding:14px 18px">
        <div class="controls-row" style="margin-bottom:0;justify-content:space-between">
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
            <div class="seg-group" id="gh-color-seg">
              <button class="seg-btn ${ghostState.myColor === "w" ? "active" : ""}" data-col="w">⬜ Play White</button>
              <button class="seg-btn ${ghostState.myColor === "b" ? "active" : ""}" data-col="b">⬛ Play Black</button>
            </div>
            <button class="btn primary" id="gh-start">▶ ${active ? "Restart Match" : "Play vs " + esc(gh ? gh.name : "Ghost")}</button>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${active ? `<span class="tag good">📖 Book: ${ghostState.bookHits}</span><span class="tag warn">🎭 Style: ${ghostState.styleHits}</span>` : ""}
          </div>
        </div>
      </div>

      ${active ? `
        <div class="trainer-grid">
          <div class="board-shell">
            <div class="board-top-bar">
              <span><strong>👻 ${esc(gh.name)}</strong> (${gh.rating}) ${ghostCapHtml}</span>
              <span class="tag warn">${esc(gh.era)}</span>
            </div>
            <div id="ghost-board"></div>
            <div class="board-bottom-bar">
              <span><strong>You</strong> (${ghostState.myColor === "w" ? "White" : "Black"}) ${myCapHtml}</span>
              <div style="display:flex;gap:6px">
                <button class="btn tiny" id="gh-flip">⇅ Flip</button>
                ${!ghostState.over ? `<button class="btn tiny" id="gh-resign">Resign</button>` : ""}
              </div>
            </div>
          </div>

          <div class="card" style="margin-bottom:0">
            ${statusHtml}
            ${ghStyle ? `
              <div class="style-dna-mini">
                <div class="style-dna-head">
                  <span>🎭 ${esc(gh.name)}'s Style DNA — <strong>${esc(ghStyle.archetype)}</strong></span>
                  <span class="card-note">Agg ${ghStyle.aggression} • Trade ${ghStyle.tradeAppetite} • Castle ${ghStyle.castleRate}%</span>
                </div>
                <div class="style-pills">
                  ${ghPills.map((pl) => `<span class="tag ${pl.tone === "amber" ? "warn" : pl.tone}" style="font-size:11px">${esc(pl.label)}</span>`).join("")}
                </div>
              </div>` : ""}
            ${ghostState.pendingPromo ? `
              <div class="feedback-box info">
                <strong>Promote to:</strong>
                <div class="promo-row">
                  ${["q", "r", "b", "n"].map((pp) => `<button class="btn promo-btn" data-promo="${pp}">${({ q: "♛ Queen", r: "♜ Rook", b: "♝ Bishop", n: "♞ Knight" }[pp])}</button>`).join("")}
                </div>
              </div>` : ""}
            <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;margin-bottom:8px">
              Match Moves (${Math.ceil(ghostState.moves.length / 2)} moves)
            </div>
            <div class="move-tape" id="gh-moves" style="max-height:290px">
              ${(() => {
                let html = "";
                const ico = (mv) => mv.source === "book" ? " 📖" : mv.source === "style" ? " 🎭" : "";
                for (let i = 0; i < ghostState.moves.length; i += 2) {
                  const w = ghostState.moves[i], b = ghostState.moves[i + 1];
                  html += `<div class="move-num">${Math.floor(i / 2) + 1}.</div>`;
                  html += `<div class="move-btn" style="cursor:default" title="${esc(w.detail || "")}">${esc(w.san)}${ico(w)}</div>`;
                  html += b ? `<div class="move-btn" style="cursor:default" title="${esc(b.detail || "")}">${esc(b.san)}${ico(b)}</div>` : `<div></div>`;
                }
                return html || `<div style="grid-column:1/-1;color:var(--text-dim);padding:6px">Make your first move on the board!</div>`;
              })()}
            </div>
            <p class="card-note">📖 = real ${gh.year} opening book • 🎭 = driven by your extracted ${gh.year} Style DNA.</p>
          </div>
        </div>
      ` : ""}
    `;

    root.querySelectorAll("[data-gh]").forEach((b) => {
      b.addEventListener("click", () => {
        ghostState.selectedId = b.dataset.gh;
        if (!active) renderGhostPage(root, navigateFn);
        else startGhostMatch(root, navigateFn);
      });
    });
    root.querySelectorAll("#gh-color-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        ghostState.myColor = b.dataset.col;
        renderGhostPage(root, navigateFn);
      });
    });
    document.getElementById("gh-start").addEventListener("click", () => startGhostMatch(root, navigateFn));

    // Pit all 4 Ghosts in Bot Arena!
    const pitBtn = document.getElementById("gh-arena-pit");
    if (pitBtn) {
      pitBtn.addEventListener("click", () => {
        if (window.ChessArena && window.ChessArena._state) {
          const st = window.ChessArena._state;
          st.usernames = ghosts.map((g) => g.id);
          st.schedule = window.ChessArena.scheduleRR(st.usernames.length);
          st.standings = {};
          st.usernames.forEach((u) => {
            const p = st.profiles[u];
            st.standings[u] = { pts: 0, w: 0, d: 0, l: 0, name: (p && p.display) || u };
          });
          st.results = [];
          st.gi = 0;
          st.match = null;
          st.running = false;
          st.built = true;
          if (navigateFn) navigateFn("arena");
        }
      });
    }

    if (!active) return;

    const flipBtn = document.getElementById("gh-flip");
    if (flipBtn) flipBtn.addEventListener("click", () => { ghostState.myColor = ghostState.myColor === "w" ? "b" : "w"; renderGhostPage(root, navigateFn); });
    const resBtn = document.getElementById("gh-resign");
    if (resBtn) resBtn.addEventListener("click", () => { ghostState.over = true; ghostState.result = "loss"; ghostState.reason = "resigned"; renderGhostPage(root, navigateFn); });
    root.querySelectorAll(".promo-btn").forEach((b) => {
      b.addEventListener("click", () => {
        if (ghostState.pendingPromo) applyGhostHuman(root, navigateFn, ghostState.pendingPromo.from, ghostState.pendingPromo.to, b.dataset.promo);
      });
    });

    const boardEl = document.getElementById("ghost-board");
    if (boardEl) {
      ChessUI.renderBoard(boardEl, {
        fen: ghostState.game.fen(),
        flipped: ghostState.myColor === "b",
        selectedSq: ghostState.sel,
        legalDests: ghostState.dests,
        lastMove: ghostState.lastMove,
        onSquareClick: (sq, piece) => {
          if (!isHumanTurn || ghostState.pendingPromo) return;
          const mine = piece && piece.startsWith(ghostState.myColor);
          if (!ghostState.sel) {
            if (mine) { ghostState.sel = sq; ghostState.dests = ghostState.game.legalDestinations(sq).map((d) => d.to); renderGhostPage(root, navigateFn); }
            return;
          }
          if (sq === ghostState.sel) { ghostState.sel = null; ghostState.dests = []; renderGhostPage(root, navigateFn); return; }
          if (mine) { ghostState.sel = sq; ghostState.dests = ghostState.game.legalDestinations(sq).map((d) => d.to); renderGhostPage(root, navigateFn); return; }
          attemptGhostHuman(root, navigateFn, ghostState.sel, sq);
        },
        onMove: (from, to) => {
          if (!isHumanTurn || ghostState.pendingPromo) return;
          const pc = ghostState.game.get(from);
          if (pc && pc.startsWith(ghostState.myColor)) attemptGhostHuman(root, navigateFn, from, to);
        },
      });
    }
    const mvBox = document.getElementById("gh-moves");
    if (mvBox) mvBox.scrollTop = mvBox.scrollHeight;
  }

  function startGhostMatch(root, navigateFn) {
    const ghosts = getX().ghosts || [];
    const gh = ghosts.find((g) => g.id === ghostState.selectedId) || ghosts[0];
    if (!gh) return;
    ghostState.ghostObj = gh;
    ghostState.bot = Bots.makeBot(gh);
    ghostState.game = new MiniChess();
    ghostState.moves = [];
    ghostState.sel = null;
    ghostState.dests = [];
    ghostState.lastMove = null;
    ghostState.over = false;
    ghostState.result = null;
    ghostState.reason = null;
    ghostState.pendingPromo = null;
    ghostState.thinking = false;
    ghostState.lastBotMeta = null;
    ghostState.recentKeys = [];
    ghostState.bookHits = 0;
    ghostState.styleHits = 0;
    renderGhostPage(root, navigateFn);
    if (ghostState.game.turn() !== ghostState.myColor) {
      ghostState.thinking = true;
      renderGhostPage(root, navigateFn);
      setTimeout(() => ghostReply(root, navigateFn), 360);
    }
  }

  function attemptGhostHuman(root, navigateFn, from, to) {
    const g = ghostState.game;
    if (!g.isLegal(from, to)) { ghostState.sel = null; ghostState.dests = []; renderGhostPage(root, navigateFn); return; }
    const pc = g.get(from);
    if (pc && pc.toUpperCase() === "P" && (to[1] === "8" || to[1] === "1")) {
      ghostState.pendingPromo = { from, to };
      renderGhostPage(root, navigateFn);
      return;
    }
    applyGhostHuman(root, navigateFn, from, to, null);
  }

  function applyGhostHuman(root, navigateFn, from, to, promo) {
    const m = ghostState.game.move(from + to + (promo || ""));
    const san = m ? m.san : from + to;
    ghostState.moves.push({ san, source: "human" });
    ghostState.recentKeys.push(Bots.bookKey(ghostState.game.fen()));
    if (ghostState.recentKeys.length > 16) ghostState.recentKeys.shift();
    if (ChessUI.playSound) ChessUI.playSound(ChessUI.soundForSan(san));
    ghostState.lastMove = { from, to };
    ghostState.sel = null;
    ghostState.dests = [];
    ghostState.pendingPromo = null;
    if (checkGhostOver()) { renderGhostPage(root, navigateFn); return; }
    ghostState.thinking = true;
    renderGhostPage(root, navigateFn);
    setTimeout(() => ghostReply(root, navigateFn), 360);
  }

  function ghostReply(root, navigateFn) {
    if (ghostState.over || !ghostState.game) return;
    const mv = Bots.chooseMove(ghostState.game, ghostState.bot, { recentKeys: ghostState.recentKeys });
    if (!mv) { checkGhostOver(); ghostState.thinking = false; renderGhostPage(root, navigateFn); return; }
    const applied = ghostState.game.move(mv);
    const san = applied ? applied.san : mv.from + mv.to;
    ghostState.moves.push({ san, source: mv.source, detail: mv.detail });
    ghostState.recentKeys.push(Bots.bookKey(ghostState.game.fen()));
    if (ghostState.recentKeys.length > 16) ghostState.recentKeys.shift();
    if (ChessUI.playSound) ChessUI.playSound(ChessUI.soundForSan(san));
    ghostState.lastMove = { from: mv.from, to: mv.to };
    ghostState.lastBotMeta = { san, source: mv.source, detail: mv.detail };
    if (mv.source === "book") ghostState.bookHits += 1;
    else if (mv.source === "style") ghostState.styleHits += 1;
    ghostState.thinking = false;
    checkGhostOver();
    renderGhostPage(root, navigateFn);
  }

  function checkGhostOver() {
    const g = ghostState.game;
    if (g.isCheckmate()) { ghostState.over = true; ghostState.reason = "checkmate"; ghostState.result = g.turn() === ghostState.myColor ? "loss" : "win"; return true; }
    if (g.isStalemate()) { ghostState.over = true; ghostState.reason = "stalemate"; ghostState.result = "draw"; return true; }
    if (g.halfmove >= 100) { ghostState.over = true; ghostState.reason = "50-move rule"; ghostState.result = "draw"; return true; }
    return false;
  }

  /* ==================== 2. FIND YOUR OWN BRILLIANCE ==================== */
  function brilStorageKey() {
    const u = getUser().toLowerCase();
    return u === "saumitraphatak" ? "cc_brilliance_solved" : `cc_brilliance_solved_${u}`;
  }
  function loadBrilSolved() {
    try { return new Set(JSON.parse(safeStore.getItem(brilStorageKey()) || "[]")); }
    catch (e) { return new Set(); }
  }
  const brilState = {
    motif: "all",
    idx: 0,
    selectedSq: null,
    hintSq: null,
    revealed: false,
    feedback: null,
    pvIndex: 0,
    pendingPromo: null,
    flipOverride: null,
    solved: loadBrilSolved(),
  };
  function saveBril() { safeStore.setItem(brilStorageKey(), JSON.stringify([...brilState.solved])); }
  function resetBrilMove() {
    brilState.selectedSq = null; brilState.hintSq = null; brilState.revealed = false;
    brilState.feedback = null; brilState.pvIndex = 0; brilState.pendingPromo = null; brilState.flipOverride = null;
  }

  function renderBrilliancePage(root) {
    const all = getX().brilliance || [];
    const isBrowser = !!(window.CHESS_DATA && window.CHESS_DATA.stockfish && window.CHESS_DATA.stockfish.browser_mode);
    const motifs = [...new Set(all.map((p) => p.motif))];
    const list = brilState.motif === "all" ? all : all.filter((p) => p.motif === brilState.motif);
    if (brilState.idx >= list.length) brilState.idx = 0;
    const pz = list[brilState.idx] || null;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">✨ Find Your Own Brilliance</h1>
          <p class="page-subtitle">
            <strong>${all.length} ${isBrowser ? "checkmate-finish shots" : "Stockfish-verified winning shots"}</strong> from <strong>@${esc(getUser())}</strong>'s actual victories. Can you spot the killer blows Past You found?
          </p>
        </div>
        <div class="tag good" style="font-size:14px;padding:7px 14px">
          Rediscovered: ${brilState.solved.size} / ${all.length}
        </div>
      </div>

      <div class="controls-row">
        <div class="seg-group" id="br-motif-seg">
          <button class="seg-btn ${brilState.motif === "all" ? "active" : ""}" data-m="all">All (${all.length})</button>
          ${motifs.map((m) => `<button class="seg-btn ${brilState.motif === m ? "active" : ""}" data-m="${esc(m)}">${esc(m)}</button>`).join("")}
        </div>
      </div>

      ${!pz ? `<div class="card">No brilliance positions found in the loaded games. Try loading a wider timeframe above!</div>` : `
        <div class="trainer-grid">
          <div class="board-shell">
            <div class="board-top-bar">
              <span><strong>${esc(pz.opponent)}</strong> (${pz.opp_rating})</span>
              <span class="tag info" style="text-transform:uppercase">${esc(pz.tc)} • ${pz.year}</span>
            </div>
            <div id="bril-board"></div>
            <div class="board-bottom-bar">
              <span><strong>${esc(getUser())}</strong> (${pz.my_rating}) • ${pz.color === "white" ? "White to move" : "Black to move"}</span>
              <span>
                <button class="btn tiny" id="br-flip">⇅ Flip</button>
                Move ${pz.move_number}
              </span>
            </div>
            ${brilState.revealed ? `
              <div class="pv-bar">
                <span class="pv-label">Actual finish</span>
                <button class="btn tiny" id="br-pv-start">⏮</button>
                <button class="btn tiny" id="br-pv-prev">◀</button>
                <span class="pv-pos mono">${brilState.pvIndex} / ${pz.pv_san.length}</span>
                <button class="btn tiny" id="br-pv-next">▶</button>
                <span class="pv-moves mono">${pz.pv_san.map((s, i) => `<span class="${i < brilState.pvIndex ? "pv-done" : ""}">${esc(s)}</span>`).join(" ")}</span>
              </div>
            ` : ""}
          </div>

          <div class="card" style="margin-bottom:0">
            <div class="card-header">
              <div>
                <span class="tag warn">${esc(pz.motif)}</span>
                <span class="tag good" style="margin-left:6px">${isBrowser ? esc(pz.eval_str) : `SF19: ${esc(pz.eval_str)}`}</span>
                ${brilState.solved.has(pz.id) ? `<span class="tag good" style="margin-left:6px">✨ Nailed It</span>` : ""}
              </div>
              <span class="card-note">#${brilState.idx + 1} of ${list.length}</span>
            </div>

            <div style="font-size:16px;font-weight:700;margin-bottom:4px">${esc(pz.headline)}</div>
            <div class="card-note" style="margin-bottom:12px">${esc(pz.opening)} • Played ${esc(pz.date)}</div>

            ${brilState.pendingPromo ? `
              <div class="feedback-box info">
                <strong>Promote to:</strong>
                <div class="promo-row">
                  ${["q", "r", "b", "n"].map((pp) => `<button class="btn promo-btn" data-promo="${pp}">${({ q: "♛ Queen", r: "♜ Rook", b: "♝ Bishop", n: "♞ Knight" }[pp])}</button>`).join("")}
                </div>
              </div>
            ` : brilState.feedback ? `
              <div class="feedback-box ${brilState.feedback.type}">${brilState.feedback.html}</div>
            ` : `
              <div class="feedback-box info">${esc(pz.story)}</div>
            `}

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
              ${!brilState.revealed ? `
                <button class="btn amber" id="br-hint">💡 Hint</button>
                <button class="btn" id="br-reveal">👁️ Reveal Past You's Move</button>
              ` : ""}
              <button class="btn primary" id="br-next">Next Brilliance →</button>
              <a class="pill-link ${navigator.onLine ? "" : "disabled"}" href="${esc(pz.url)}" target="_blank" rel="noopener">Open Game ↗</a>
            </div>

            <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Brilliance Vault (${list.length})</div>
            <div class="puzzle-list-mini">
              ${list.map((item, i) => `
                <button class="puzzle-row-btn ${i === brilState.idx ? "active" : ""} ${brilState.solved.has(item.id) ? "solved" : ""}" data-bidx="${i}">
                  <span>${brilState.solved.has(item.id) ? "✨ " : ""}<strong>#${item.id}</strong> ${esc(item.headline)}</span>
                  <span style="color:var(--text-dim)">${esc(item.eval_str)}</span>
                </button>
              `).join("")}
            </div>
          </div>
        </div>
      `}
    `;

    root.querySelectorAll("#br-motif-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { brilState.motif = b.dataset.m; brilState.idx = 0; resetBrilMove(); renderBrilliancePage(root); });
    });
    if (!pz) return;

    const myPrefix = pz.color === "white" ? "w" : "b";
    const flipped = typeof brilState.flipOverride === "boolean" ? brilState.flipOverride : (pz.color === "black");
    const solveGame = new MiniChess(pz.fen);
    let shownFen = pz.fen, lastMove = null, legalDests = [], arrows = [], highlightGood = [];

    if (brilState.revealed) {
      const gp = new MiniChess(pz.fen);
      for (let i = 0; i < brilState.pvIndex; i++) {
        const m = gp.moveSan(pz.pv_san[i]);
        if (!m) break;
        lastMove = { from: m.fromName, to: m.toName };
      }
      shownFen = gp.fen();
      if (brilState.pvIndex === 0) {
        const bF = pz.best_uci.slice(0, 2), bT = pz.best_uci.slice(2, 4);
        arrows.push({ from: bF, to: bT, color: "#10b981" });
        highlightGood.push(bF, bT);
      }
    } else if (brilState.selectedSq) {
      legalDests = solveGame.legalDestinations(brilState.selectedSq).map((d) => d.to);
    }

    function finalizeBril(from, to, promo) {
      const attempt4 = from + to;
      const best4 = pz.best_uci.slice(0, 4);
      const bestP = pz.best_uci.length > 4 ? pz.best_uci[4] : null;
      const correct = attempt4 === best4 && (bestP ? promo === bestP : true);
      brilState.selectedSq = null; brilState.pendingPromo = null;
      if (correct) {
        brilState.solved.add(pz.id); saveBril();
        brilState.revealed = true; brilState.pvIndex = 1;
        brilState.feedback = {
          type: "success",
          html: isBrowser
            ? `<strong>✨ Brilliant! ${esc(pz.best_san)}!!</strong> — You matched Past You's winning checkmate (${pz.date}, ${esc(pz.eval_str)})! Step through the finish with ▶.`
            : `<strong>✨ Brilliant! ${esc(pz.best_san)}!!</strong> — You matched both Past You (${pz.date}) and Stockfish 19 (${esc(pz.eval_str)})! Step through the finish with ▶.`,
        };
      } else {
        let san = attempt4;
        try { const c = new MiniChess(pz.fen); const mm = c.move(from + to + (promo || "")); if (mm) san = mm.san; } catch (e) {}
        brilState.feedback = {
          type: "error",
          html: `<strong>Not quite (${esc(san)}).</strong> Past You found something sharper (<em>${esc(pz.motif)}</em>). Try again or click Hint!`,
        };
      }
      renderBrilliancePage(root);
    }

    function tryBril(from, to) {
      if (brilState.revealed) return;
      if (!solveGame.isLegal(from, to)) { brilState.selectedSq = null; renderBrilliancePage(root); return; }
      const pc = solveGame.get(from);
      if (pc && pc.toUpperCase() === "P" && (to[1] === "8" || to[1] === "1")) { brilState.pendingPromo = { from, to }; renderBrilliancePage(root); return; }
      finalizeBril(from, to, null);
    }

    ChessUI.renderBoard(document.getElementById("bril-board"), {
      fen: shownFen, flipped,
      selectedSq: brilState.revealed ? null : brilState.selectedSq,
      hintSq: brilState.revealed ? null : brilState.hintSq,
      legalDests, lastMove, highlightGood, arrows,
      onSquareClick: (sq, piece) => {
        if (brilState.revealed || brilState.pendingPromo) return;
        if (!brilState.selectedSq) { if (piece && piece.startsWith(myPrefix)) { brilState.selectedSq = sq; renderBrilliancePage(root); } return; }
        if (sq === brilState.selectedSq) { brilState.selectedSq = null; renderBrilliancePage(root); return; }
        if (piece && piece.startsWith(myPrefix)) { brilState.selectedSq = sq; renderBrilliancePage(root); return; }
        tryBril(brilState.selectedSq, sq);
      },
      onMove: (from, to) => {
        if (brilState.revealed || brilState.pendingPromo) return;
        const pc = solveGame.get(from);
        if (pc && pc.startsWith(myPrefix)) tryBril(from, to);
      },
    });

    document.getElementById("br-flip").addEventListener("click", () => { brilState.flipOverride = !flipped; renderBrilliancePage(root); });
    document.getElementById("br-next").addEventListener("click", () => { brilState.idx = (brilState.idx + 1) % list.length; resetBrilMove(); renderBrilliancePage(root); });
    const hBtn = document.getElementById("br-hint");
    if (hBtn) hBtn.addEventListener("click", () => { brilState.hintSq = pz.best_uci.slice(0, 2); brilState.feedback = { type: "info", html: `<strong>💡 Hint:</strong> look at the piece on <strong class="mono">${pz.best_uci.slice(0, 2)}</strong>.` }; renderBrilliancePage(root); });
    const rBtn = document.getElementById("br-reveal");
    if (rBtn) rBtn.addEventListener("click", () => {
      brilState.revealed = true; brilState.pvIndex = 0;
      brilState.feedback = { type: "info", html: `<strong>✨ Past You played <span class="mono">${esc(pz.best_san)}!!</span></strong> (${isBrowser ? esc(pz.eval_str) : `SF19: ${esc(pz.eval_str)}`}). Continuation: <span class="mono">${esc(pz.pv_san.join(" "))}</span>.` };
      renderBrilliancePage(root);
    });
    const ps = document.getElementById("br-pv-start"), pp = document.getElementById("br-pv-prev"), pn = document.getElementById("br-pv-next");
    if (ps) ps.addEventListener("click", () => { brilState.pvIndex = 0; renderBrilliancePage(root); });
    if (pp) pp.addEventListener("click", () => { brilState.pvIndex = Math.max(0, brilState.pvIndex - 1); renderBrilliancePage(root); });
    if (pn) pn.addEventListener("click", () => { brilState.pvIndex = Math.min(pz.pv_san.length, brilState.pvIndex + 1); renderBrilliancePage(root); });
    root.querySelectorAll(".promo-btn").forEach((b) => b.addEventListener("click", () => { if (brilState.pendingPromo) finalizeBril(brilState.pendingPromo.from, brilState.pendingPromo.to, b.dataset.promo); }));
    root.querySelectorAll("[data-bidx]").forEach((b) => b.addEventListener("click", () => { brilState.idx = parseInt(b.dataset.bidx, 10); resetBrilMove(); renderBrilliancePage(root); }));
  }

  /* ==================== 3. CHESS DNA & 8x8 BOARD HEATMAPS ==================== */
  const dnaState = {
    year: "all",
    compareYear: "2021",
    mapKey: "mate_delivered",
  };

  function buildRadarSvg(primaryAxes, compareAxes) {
    const cx = 175, cy = 155, R = 105;
    const n = primaryAxes.length;
    const pt = (i, val) => {
      const ang = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const r = (val / 100) * R;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    };
    const ring = (pct) => {
      const pts = [];
      for (let i = 0; i < n; i++) pts.push(pt(i, pct).map((v) => v.toFixed(1)).join(","));
      return `<polygon points="${pts.join(" ")}" fill="none" stroke="rgba(212,168,83,0.2)" stroke-width="1" />`;
    };
    const poly = (axes, fill, stroke) => {
      const pts = axes.map((a, i) => pt(i, a.value).map((v) => v.toFixed(1)).join(",")).join(" ");
      return `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="2.2" />`;
    };
    const spokes = primaryAxes.map((a, i) => {
      const [x2, y2] = pt(i, 100);
      const [lx, ly] = pt(i, 122);
      const anchor = Math.abs(lx - cx) < 15 ? "middle" : (lx > cx ? "start" : "end");
      return `
        <line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="rgba(212,168,83,0.18)" stroke-width="1" />
        <text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" fill="#e8dfd1" font-size="11.5" font-weight="600">${esc(a.label)}</text>
      `;
    }).join("");

    const dots = primaryAxes.map((a, i) => {
      const [x, y] = pt(i, a.value);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="#6db36b" stroke="#14110e" stroke-width="1.5" />`;
    }).join("");

    return `
      <svg viewBox="0 0 350 310" style="width:100%;max-width:390px;display:block;margin:0 auto">
        ${[25, 50, 75, 100].map(ring).join("")}
        ${spokes}
        ${compareAxes ? poly(compareAxes, "rgba(212,168,83,0.16)", "#d4a853") : ""}
        ${poly(primaryAxes, "rgba(109,179,107,0.22)", "#6db36b")}
        ${dots}
      </svg>
    `;
  }

  function renderDnaPage(root) {
    const dna = getX().dna;
    if (!dna) { root.innerHTML = `<div class="card">Chess DNA data not found.</div>`; return; }

    const years = Object.keys(dna.radar);
    const numYears = years.filter((y) => y !== "all").sort();
    const yrSpan = numYears.length ? ` (${numYears[0]}${numYears.length > 1 ? `–${numYears[numYears.length - 1]}` : ""})` : "";
    const isBrowser = !!(window.CHESS_DATA && window.CHESS_DATA.stockfish && window.CHESS_DATA.stockfish.browser_mode);
    if (dnaState.compareYear !== "none" && !dna.radar[dnaState.compareYear]) {
      dnaState.compareYear = numYears[0] || "none";
    }
    const prim = dna.radar[dnaState.year] || dna.radar.all;
    const comp = (dnaState.compareYear && dnaState.compareYear !== "none" && dnaState.compareYear !== dnaState.year)
      ? dna.radar[dnaState.compareYear] : null;

    const mapMeta = {
      mate_delivered: { label: "👑 Checkmates Delivered", color: [16, 185, 129], desc: "Opponent king square where you delivered checkmate across all loaded games." },
      mate_suffered:  { label: "💀 Checkmates Suffered", color: [244, 63, 94], desc: "Your king square when you got checkmated." },
      captures_made:  { label: "⚔️ Capture Hotspots", color: [56, 189, 248], desc: `Squares where you captured pieces most (sampled across ${dna.sampled_games.toLocaleString()} games).` },
      ...(isBrowser ? {} : { blunder_squares: { label: "🚨 Blunder Squares (SF19)", color: [245, 158, 11], desc: "Destination squares of your Stockfish 19 flagged blunders." } }),
    };
    if (!mapMeta[dnaState.mapKey]) dnaState.mapKey = "mate_delivered";
    const curMap = dna.heatmaps[dnaState.mapKey] || [];
    const curMeta = mapMeta[dnaState.mapKey];
    const maxVal = Math.max(...curMap, 1);

    const files = "abcdefgh";
    let boardCells = "";
    for (let rank = 7; rank >= 0; rank--) {
      for (let file = 0; file < 8; file++) {
        const idx = rank * 8 + file;
        const val = curMap[idx] || 0;
        const ratio = val / maxVal;
        const [r, g, b] = curMeta.color;
        const alpha = val === 0 ? 0.04 : (0.14 + ratio * 0.78).toFixed(2);
        const sqName = files[file] + (rank + 1);
        const isLight = (rank + file) % 2 === 1;
        boardCells += `
          <div class="hm-sq ${isLight ? "light" : "dark"}" title="${sqName}: ${val}"
               style="background:rgba(${r},${g},${b},${alpha})">
            <span class="hm-coord">${sqName}</span>
            ${val > 0 ? `<span class="hm-val">${val}</span>` : ""}
          </div>
        `;
      }
    }

    const pieceNames = { Q: "♛ Queen", R: "♜ Rook", N: "♞ Knight", B: "♝ Bishop", P: "♟ Pawn", K: "♚ King" };
    const matePieces = Object.entries(dna.pieces.mate_by_piece || {});
    const maxMP = Math.max(...matePieces.map((x) => x[1]), 1);
    const capPieces = Object.entries(dna.pieces.captures_by_piece || {});
    const maxCP = Math.max(...capPieces.map((x) => x[1]), 1);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🧬 Chess DNA &amp; 8×8 Board Heatmaps</h1>
          <p class="page-subtitle">Your playing style fingerprint${yrSpan} and spatial heatmaps showing where your battles are won and lost on the 64 squares.</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Checkmates Delivered</div>
          <div class="kpi-value" style="color:var(--emerald)">${dna.total_mates_delivered.toLocaleString()}</div>
          <div class="kpi-sub">Favorite mating sq: <strong class="mono">${dna.highlights.top_mate_sq.square}</strong> (${dna.highlights.top_mate_sq.count}×)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Checkmates Suffered</div>
          <div class="kpi-value" style="color:var(--rose)">${dna.total_mates_suffered.toLocaleString()}</div>
          <div class="kpi-sub">Most dangerous sq: <strong class="mono">${dna.highlights.top_mated_sq.square}</strong> (${dna.highlights.top_mated_sq.count}×)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Bloodiest Capture Square</div>
          <div class="kpi-value mono" style="color:var(--sky)">${dna.highlights.top_capture_sq.square.toUpperCase()}</div>
          <div class="kpi-sub">${dna.highlights.top_capture_sq.count.toLocaleString()} captures on ${dna.highlights.top_capture_sq.square}</div>
        </div>
        ${isBrowser ? `
        <div class="kpi-card">
          <div class="kpi-label">Games Sampled</div>
          <div class="kpi-value" style="color:var(--amber)">${dna.sampled_games.toLocaleString()}</div>
          <div class="kpi-sub">Live spatial scan in browser</div>
        </div>` : `
        <div class="kpi-card">
          <div class="kpi-label">Top Blunder Square (SF19)</div>
          <div class="kpi-value" style="color:var(--amber)">${dna.highlights.top_blunder_sq.square.toUpperCase()}</div>
          <div class="kpi-sub">${dna.highlights.top_blunder_sq.count} blunders landed on ${dna.highlights.top_blunder_sq.square}</div>
        </div>`}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">6-Axis Style DNA Radar</h2>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <select class="select-box" id="dna-year-sel" aria-label="Primary year">
                ${years.map((y) => `<option value="${y}" ${dnaState.year === y ? "selected" : ""}>${y === "all" ? "All-Time" : y}</option>`).join("")}
              </select>
              <span class="card-note">vs</span>
              <select class="select-box" id="dna-comp-sel" aria-label="Compare year">
                <option value="none" ${dnaState.compareYear === "none" ? "selected" : ""}>No overlay</option>
                ${years.map((y) => `<option value="${y}" ${dnaState.compareYear === y ? "selected" : ""}>${y === "all" ? "All-Time" : y}</option>`).join("")}
              </select>
            </div>
          </div>

          ${buildRadarSvg(prim.axes, comp ? comp.axes : null)}

          <div style="display:flex;gap:16px;justify-content:center;font-size:12px;margin:6px 0 14px;color:var(--text-muted)">
            <span><strong style="color:var(--emerald)">● ${dnaState.year === "all" ? "All-Time" : dnaState.year}</strong> (${prim.games.toLocaleString()} games)</span>
            ${comp ? `<span><strong style="color:var(--amber)">● ${dnaState.compareYear === "all" ? "All-Time" : dnaState.compareYear}</strong> (${comp.games.toLocaleString()} games)</span>` : ""}
          </div>

          <div class="bar-list">
            ${prim.axes.map((a, i) => {
              const cv = comp ? comp.axes[i].value : null;
              const diff = cv != null ? a.value - cv : null;
              return `
                <div class="bar-row">
                  <div class="bar-top">
                    <span class="bar-label">${esc(a.label)}</span>
                    <span class="bar-val"><strong>${a.value}/100</strong>${diff != null ? ` <span style="color:${diff >= 0 ? "var(--emerald)" : "var(--rose)"}">(${diff >= 0 ? "+" : ""}${diff})</span>` : ""}</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill ${a.value >= 70 ? "" : a.value >= 55 ? "sky" : "amber"}" style="width:${a.value}%"></div></div>
                </div>`;
            }).join("")}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">8×8 Spatial Board Heatmap</h2>
          </div>
          <div class="seg-group" id="dna-map-seg" style="flex-wrap:wrap;margin-bottom:12px">
            ${Object.entries(mapMeta).map(([k, m]) => `
              <button class="seg-btn ${dnaState.mapKey === k ? "active" : ""}" data-mk="${k}">${m.label}</button>
            `).join("")}
          </div>
          <p class="card-note" style="margin-bottom:12px">${esc(curMeta.desc)}</p>
          <div class="hm-board">${boardCells}</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h2 class="card-title">👑 Checkmates Delivered by Piece</h2></div>
          <div class="bar-list">
            ${matePieces.map(([sym, cnt]) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${pieceNames[sym] || sym}</span>
                  <span class="bar-val"><strong>${cnt}</strong> mates (${((cnt / Math.max(dna.total_mates_delivered, 1)) * 100).toFixed(1)}%)</span>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${(100 * cnt / maxMP).toFixed(1)}%"></div></div>
              </div>`).join("")}
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h2 class="card-title">⚔️ Captures Made by Piece</h2></div>
          <div class="bar-list">
            ${capPieces.map(([sym, cnt]) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${pieceNames[sym] || sym}</span>
                  <span class="bar-val"><strong>${cnt.toLocaleString()}</strong> captures</span>
                </div>
                <div class="bar-track"><div class="bar-fill sky" style="width:${(100 * cnt / maxCP).toFixed(1)}%"></div></div>
              </div>`).join("")}
          </div>
        </div>
      </div>
    `;

    document.getElementById("dna-year-sel").addEventListener("change", (e) => { dnaState.year = e.target.value; renderDnaPage(root); });
    document.getElementById("dna-comp-sel").addEventListener("change", (e) => { dnaState.compareYear = e.target.value; renderDnaPage(root); });
    root.querySelectorAll("#dna-map-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { dnaState.mapKey = b.dataset.mk; renderDnaPage(root); });
    });
  }

  /* ==================== 4. RIVALS & NEMESIS BOARD ==================== */
  const rivalState = {
    tab: "most_played",
    search: "",
    replayGame: null,
    replayTitle: "",
    ply: 0,
    playing: false,
    flipped: false,
    _pos: [],
  };

  function tickRivalReplay(root) {
    if (rivalTimer) { clearTimeout(rivalTimer); rivalTimer = null; }
    if (!rivalState.playing || !rivalState.replayGame) return;
    if (rivalState.ply < rivalState._pos.length - 1) {
      rivalTimer = setTimeout(() => {
        if (!rivalState.playing) return;
        rivalState.ply += 1;
        renderRivalsPage(root);
        tickRivalReplay(root);
      }, 650);
    } else {
      rivalState.playing = false;
      renderRivalsPage(root);
    }
  }

  function renderRivalsPage(root) {
    const rv = getX().rivals;
    if (!rv) { root.innerHTML = `<div class="card">Rivals data not found.</div>`; return; }

    const rawRows = rv[rivalState.tab] || [];
    const rows = rivalState.search
      ? rawRows.filter((r) => r.opponent.toLowerCase().includes(rivalState.search.toLowerCase()))
      : rawRows;
    const isScalps = rivalState.tab === "scalps";

    const rg = rivalState.replayGame;
    const curPos = rg && rivalState._pos[rivalState.ply] ? rivalState._pos[rivalState.ply] : null;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">⚔️ Rivals &amp; Nemesis Board</h1>
          <p class="page-subtitle">Head-to-head history mined across <strong>${rv.unique_opponents.toLocaleString()}</strong> unique opponents and <strong>${rv.repeat_opponents.toLocaleString()}</strong> repeat rivals.</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Unique Opponents</div>
          <div class="kpi-value">${rv.unique_opponents.toLocaleString()}</div>
          <div class="kpi-sub">${rv.repeat_opponents} played 2+ times</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">#1 Most Played Rival</div>
          <div class="kpi-value" style="font-size:21px;color:var(--sky)">${esc(rv.most_played[0] ? rv.most_played[0].opponent : "—")}</div>
          <div class="kpi-sub">${rv.most_played[0] ? `${rv.most_played[0].games} games • ${rv.most_played[0].score_rate}% score` : ""}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Toughest Nemesis</div>
          <div class="kpi-value" style="font-size:21px;color:var(--rose)">${esc(rv.nemeses[0] ? rv.nemeses[0].opponent : "—")}</div>
          <div class="kpi-sub">${rv.nemeses[0] ? `${rv.nemeses[0].score_rate}% in ${rv.nemeses[0].games} games` : ""}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Highest Scalp</div>
          <div class="kpi-value" style="color:var(--emerald)">${rv.scalps[0] ? rv.scalps[0].opp_rating : "—"}</div>
          <div class="kpi-sub">${rv.scalps[0] ? `vs ${esc(rv.scalps[0].opponent)} (${rv.scalps[0].date})` : ""}</div>
        </div>
      </div>

      ${rg ? `
        <div class="card" style="border-color:rgba(16,185,129,0.38)">
          <div class="card-header">
            <div>
              <h2 class="card-title">🎬 Rivalry Replay: ${esc(rivalState.replayTitle)}</h2>
              <span class="card-note">${esc(rg.date)} • ${rg.tc.toUpperCase()} • ${esc(rg.opening)} • ${esc(rg.outcome)} (${esc(rg.end_reason)})</span>
            </div>
            <div style="display:flex;gap:8px">
              <a class="pill-link ${navigator.onLine ? "" : "disabled"}" href="${esc(rg.url)}" target="_blank" rel="noopener" style="padding:5px 10px;font-size:12px">${platLabel()} ↗</a>
              <button class="btn tiny" id="rv-close">✕ Close</button>
            </div>
          </div>
          <div class="trainer-grid">
            <div class="board-shell" style="padding:12px">
              <div id="rival-board"></div>
              <div class="theater-controls">
                <button class="btn tiny" id="rv-start">⏮</button>
                <button class="btn tiny" id="rv-prev">◀</button>
                <button class="btn primary tiny" id="rv-play">${rivalState.playing ? "⏸ Pause" : "▶ Play"}</button>
                <button class="btn tiny" id="rv-next">▶</button>
                <button class="btn tiny" id="rv-end">⏭</button>
                <button class="btn tiny" id="rv-flip" style="margin-left:auto">⇅ Flip</button>
              </div>
            </div>
            <div>
              <div class="move-tape" style="max-height:360px">
                ${(() => {
                  let h = "";
                  for (let i = 0; i < rg.moves.length; i += 2) {
                    h += `<div class="move-num">${Math.floor(i / 2) + 1}.</div>`;
                    h += `<button class="move-btn ${rivalState.ply === i + 1 ? "active" : ""}" data-rply="${i + 1}">${esc(rg.moves[i])}</button>`;
                    h += rg.moves[i + 1] ? `<button class="move-btn ${rivalState.ply === i + 2 ? "active" : ""}" data-rply="${i + 2}">${esc(rg.moves[i + 1])}</button>` : `<div></div>`;
                  }
                  return h;
                })()}
              </div>
            </div>
          </div>
        </div>
      ` : ""}

      <div class="card">
        <div class="card-header">
          <div class="seg-group" id="rv-tab-seg" style="flex-wrap:wrap">
            <button class="seg-btn ${rivalState.tab === "most_played" ? "active" : ""}" data-t="most_played">🔥 Most Played (${rv.most_played.length})</button>
            <button class="seg-btn ${rivalState.tab === "nemeses" ? "active" : ""}" data-t="nemeses">😈 Biggest Nemeses (${rv.nemeses.length})</button>
            <button class="seg-btn ${rivalState.tab === "favorites" ? "active" : ""}" data-t="favorites">😎 Best Matchups (${rv.favorites.length})</button>
            <button class="seg-btn ${rivalState.tab === "scalps" ? "active" : ""}" data-t="scalps">🏆 Highest Scalps (${rv.scalps.length})</button>
          </div>
          <input class="input-search" id="rv-search" placeholder="Filter username…" value="${esc(rivalState.search)}" />
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              ${isScalps
                ? `<tr><th>#</th><th>Opponent</th><th>Opp Elo</th><th>Your Elo</th><th>Diff</th><th>Format</th><th>Opening</th><th>Date</th><th></th></tr>`
                : `<tr><th>#</th><th>Opponent</th><th>Games</th><th>W / D / L</th><th>Score</th><th>Avg Elo</th><th>Favorite Opening</th><th>Last Played</th><th></th></tr>`}
            </thead>
            <tbody>
              ${rows.map((r, i) => isScalps ? `
                <tr>
                  <td>${i + 1}</td>
                  <td><strong>${esc(r.opponent)}</strong></td>
                  <td><span class="tag good">${r.opp_rating}</span></td>
                  <td>${r.my_rating}</td>
                  <td style="color:${r.diff >= 0 ? "var(--emerald)" : "var(--text-muted)"}">${r.diff >= 0 ? "+" : ""}${r.diff}</td>
                  <td style="text-transform:capitalize">${esc(r.tc)}</td>
                  <td>${esc(r.opening)}</td>
                  <td class="mono" style="color:var(--text-dim)">${esc(r.date)}</td>
                  <td><button class="btn tiny primary" data-rvplay="${i}">▶ Replay</button></td>
                </tr>
              ` : `
                <tr>
                  <td>${i + 1}</td>
                  <td><strong>${esc(r.opponent)}</strong></td>
                  <td>${r.games}</td>
                  <td>${r.w} / ${r.d} / ${r.l}</td>
                  <td><span class="tag ${scoreClass(r.score_rate)}">${r.score_rate}%</span></td>
                  <td>${r.avg_opp_rating}</td>
                  <td>${esc(r.top_opening)}</td>
                  <td class="mono" style="color:var(--text-dim)">${esc(r.last_date)}</td>
                  <td><button class="btn tiny" data-rvplay="${i}">▶ Replay</button></td>
                </tr>
              `).join("") || `<tr><td colspan="9" style="color:var(--text-muted)">No matching opponents.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelectorAll("#rv-tab-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { rivalState.tab = b.dataset.t; renderRivalsPage(root); });
    });
    document.getElementById("rv-search").addEventListener("input", (e) => { rivalState.search = e.target.value; renderRivalsPage(root); });
    root.querySelectorAll("[data-rvplay]").forEach((b) => {
      b.addEventListener("click", () => {
        stopTimers();
        const row = rows[parseInt(b.dataset.rvplay, 10)];
        if (!row || !row.sample_game) return;
        rivalState.replayGame = row.sample_game;
        rivalState.replayTitle = `${getUser()} (${row.sample_game.my_rating}) vs ${row.opponent} (${row.sample_game.opp_rating})`;
        rivalState._pos = buildPositions(row.sample_game.moves);
        rivalState.ply = 0;
        rivalState.flipped = row.sample_game.color === "black";
        rivalState.playing = true;
        renderRivalsPage(root);
        tickRivalReplay(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    if (rg && curPos) {
      ChessUI.renderBoard(document.getElementById("rival-board"), {
        fen: curPos.fen, flipped: rivalState.flipped, lastMove: curPos.lastMove,
      });
      const setP = (p) => { stopTimers(); rivalState.ply = Math.max(0, Math.min(rivalState._pos.length - 1, p)); renderRivalsPage(root); };
      document.getElementById("rv-close").addEventListener("click", () => { stopTimers(); rivalState.replayGame = null; renderRivalsPage(root); });
      document.getElementById("rv-start").addEventListener("click", () => setP(0));
      document.getElementById("rv-prev").addEventListener("click", () => setP(rivalState.ply - 1));
      document.getElementById("rv-next").addEventListener("click", () => setP(rivalState.ply + 1));
      document.getElementById("rv-end").addEventListener("click", () => setP(rivalState._pos.length - 1));
      document.getElementById("rv-flip").addEventListener("click", () => { rivalState.flipped = !rivalState.flipped; renderRivalsPage(root); });
      document.getElementById("rv-play").addEventListener("click", () => {
        if (rivalState.playing) { stopTimers(); renderRivalsPage(root); }
        else { if (rivalState.ply >= rivalState._pos.length - 1) rivalState.ply = 0; rivalState.playing = true; renderRivalsPage(root); tickRivalReplay(root); }
      });
      root.querySelectorAll("[data-rply]").forEach((b) => b.addEventListener("click", () => setP(parseInt(b.dataset.rply, 10))));
    }
  }

  /* ==================== 5. CAREER WRAPPED (2020-2026) ==================== */
  const wrapState = {
    period: "all",
    ply: 0,
    playing: false,
    flipped: false,
    _cachedPeriod: null,
    _pos: [],
  };

  function tickWrapReplay(root) {
    if (wrapTimer) { clearTimeout(wrapTimer); wrapTimer = null; }
    if (!wrapState.playing) return;
    if (wrapState.ply < wrapState._pos.length - 1) {
      wrapTimer = setTimeout(() => {
        if (!wrapState.playing) return;
        wrapState.ply += 1;
        renderWrappedPage(root);
        tickWrapReplay(root);
      }, 650);
    } else {
      wrapState.playing = false;
      renderWrappedPage(root);
    }
  }

  function renderWrappedPage(root) {
    const wr = getX().wrapped;
    if (!wr) { root.innerHTML = `<div class="card">Career Wrapped data not found.</div>`; return; }

    const p = wr.periods[wrapState.period] || wr.periods.all;
    const sig = p.signature_game;
    if (wrapState._cachedPeriod !== wrapState.period) {
      wrapState._cachedPeriod = wrapState.period;
      wrapState._pos = buildPositions(sig.moves);
      wrapState.ply = 0;
      wrapState.flipped = sig.color === "black";
    }
    const curPos = wrapState._pos[wrapState.ply] || wrapState._pos[0];
    const rDelta = (p.rapid_start && p.rapid_end) ? (p.rapid_end - p.rapid_start) : null;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🗓️ Career Wrapped</h1>
          <p class="page-subtitle"><strong>@${esc(getUser())}</strong>'s ${platLabel()} story — milestones, streaks, hours at the board, and signature victories.</p>
        </div>
      </div>

      <div class="controls-row">
        <div class="seg-group" id="wr-yr-seg" style="flex-wrap:wrap">
          <button class="seg-btn ${wrapState.period === "all" ? "active" : ""}" data-yr="all">🌟 All-Time</button>
          ${wr.years.map((y) => `<button class="seg-btn ${wrapState.period === y ? "active" : ""}" data-yr="${y}">${y}</button>`).join("")}
        </div>
      </div>

      <div class="wrapped-hero">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap">
          <div>
            <div style="font-size:12px;text-transform:uppercase;letter-spacing:.1em;color:var(--emerald);font-weight:700;margin-bottom:4px">${esc(getUser().toUpperCase())} WRAPPED</div>
            <h2 style="font-size:30px;font-weight:800;letter-spacing:-0.025em;margin-bottom:6px">${esc(p.label)}</h2>
            <p style="color:var(--text-muted);font-size:14px">
              <strong>${p.games.toLocaleString()}</strong> standard games • <strong>${p.total_moves.toLocaleString()}</strong> moves played • ~<strong>${p.est_hours.toLocaleString()} hours</strong> at the board
            </p>
          </div>
          <div style="text-align:right">
            <div style="font-size:36px;font-weight:800;color:var(--emerald);line-height:1">${p.score_rate}%</div>
            <div style="font-size:12.5px;color:var(--text-muted);margin-top:4px">${p.w.toLocaleString()}W – ${p.d.toLocaleString()}D – ${p.l.toLocaleString()}L</div>
          </div>
        </div>
        <div class="wdl-bar" style="height:12px;margin-top:16px">
          <div class="wdl-w" style="width:${(100 * p.w / p.games).toFixed(1)}%"></div>
          <div class="wdl-d" style="width:${(100 * p.d / p.games).toFixed(1)}%"></div>
          <div class="wdl-l" style="width:${(100 * p.l / p.games).toFixed(1)}%"></div>
        </div>
        <div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:12px;font-size:12.5px;color:var(--text-muted)">
          <span>⏱️ Rapid: <strong>${p.formats.rapid.toLocaleString()}</strong></span>
          <span>⚡ Blitz: <strong>${p.formats.blitz.toLocaleString()}</strong></span>
          <span>🚀 Bullet: <strong>${p.formats.bullet.toLocaleString()}</strong></span>
          <span>👑 Checkmates delivered: <strong style="color:var(--amber)">${p.checkmates_delivered.toLocaleString()}</strong></span>
          ${p.avg_acc ? `<span>🎯 Avg Accuracy: <strong>${p.avg_acc}%</strong></span>` : ""}
        </div>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="kpi-label">Peak Ratings</div>
          <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;font-size:14px">
            <div style="display:flex;justify-content:space-between"><span>⏱️ Rapid Peak</span><strong style="color:var(--emerald)">${p.peaks.rapid || "—"}</strong></div>
            <div style="display:flex;justify-content:space-between"><span>⚡ Blitz Peak</span><strong style="color:var(--amber)">${p.peaks.blitz || "—"}</strong></div>
            <div style="display:flex;justify-content:space-between"><span>🚀 Bullet Peak</span><strong style="color:var(--sky)">${p.peaks.bullet || "—"}</strong></div>
          </div>
          ${rDelta != null ? `<div class="kpi-sub" style="margin-top:10px">Rapid progression: ${p.rapid_start} → ${p.rapid_end} (<strong style="color:${rDelta >= 0 ? "var(--emerald)" : "var(--rose)"}">${rDelta >= 0 ? "+" : ""}${rDelta}</strong>)</div>` : ""}
        </div>

        <div class="card">
          <div class="kpi-label">Streaks &amp; Peak Days</div>
          <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;font-size:14px">
            <div style="display:flex;justify-content:space-between"><span>🔥 Longest Win Streak</span><strong style="color:var(--emerald)">${p.longest_win_streak} games</strong></div>
            <div style="display:flex;justify-content:space-between"><span>🧊 Longest Loss Streak</span><strong style="color:var(--rose)">${p.longest_loss_streak} games</strong></div>
            <div style="display:flex;justify-content:space-between"><span>📅 Busiest Month</span><strong>${esc(p.most_active_month.month)} (${p.most_active_month.games})</strong></div>
          </div>
          ${p.best_day ? `<div class="kpi-sub" style="margin-top:10px">Best single day: <strong>${esc(p.best_day.date)}</strong> (${p.best_day.wins}/${p.best_day.games} wins, ${p.best_day.score_rate}%)</div>` : ""}
        </div>

        <div class="card">
          <div class="kpi-label">Signature Openings</div>
          <div style="margin-top:10px;display:flex;flex-direction:column;gap:10px;font-size:13.5px">
            ${p.top_white_opening ? `
              <div>
                <div style="color:var(--text-dim);font-size:11.5px;text-transform:uppercase">⬜ Top White</div>
                <div style="font-weight:700">${esc(p.top_white_opening.name)}</div>
                <div class="card-note">${p.top_white_opening.games} games • <strong style="color:var(--emerald)">${p.top_white_opening.score_rate}%</strong> score</div>
              </div>` : ""}
            ${p.top_black_opening ? `
              <div>
                <div style="color:var(--text-dim);font-size:11.5px;text-transform:uppercase">⬛ Top Black</div>
                <div style="font-weight:700">${esc(p.top_black_opening.name)}</div>
                <div class="card-note">${p.top_black_opening.games} games • <strong style="color:var(--sky)">${p.top_black_opening.score_rate}%</strong> score</div>
              </div>` : ""}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🏆 Signature Win of ${esc(p.label)}</h2>
            <span class="card-note">${esc(sig.date)} • ${sig.tc.toUpperCase()} • ${esc(getUser())} (${sig.my_rating}) vs ${esc(sig.opponent)} (${sig.opp_rating}) • ${esc(sig.opening)}${sig.my_acc ? ` • ${sig.my_acc}% acc` : ""}</span>
          </div>
          <a class="pill-link ${navigator.onLine ? "" : "disabled"}" href="${esc(sig.url)}" target="_blank" rel="noopener" style="padding:5px 10px;font-size:12px">${platLabel()} ↗</a>
        </div>
        <div class="trainer-grid">
          <div class="board-shell" style="padding:12px">
            <div id="wrap-board"></div>
            <div class="theater-controls">
              <button class="btn tiny" id="wr-start">⏮</button>
              <button class="btn tiny" id="wr-prev">◀</button>
              <button class="btn primary tiny" id="wr-play">${wrapState.playing ? "⏸ Pause" : "▶ Play"}</button>
              <button class="btn tiny" id="wr-next">▶</button>
              <button class="btn tiny" id="wr-end">⏭</button>
              <button class="btn tiny" id="wr-flip" style="margin-left:auto">⇅ Flip</button>
            </div>
          </div>
          <div>
            <div class="move-tape" style="max-height:360px">
              ${(() => {
                let h = "";
                for (let i = 0; i < sig.moves.length; i += 2) {
                  h += `<div class="move-num">${Math.floor(i / 2) + 1}.</div>`;
                  h += `<button class="move-btn ${wrapState.ply === i + 1 ? "active" : ""}" data-wply="${i + 1}">${esc(sig.moves[i])}</button>`;
                  h += sig.moves[i + 1] ? `<button class="move-btn ${wrapState.ply === i + 2 ? "active" : ""}" data-wply="${i + 2}">${esc(sig.moves[i + 1])}</button>` : `<div></div>`;
                }
                return h;
              })()}
            </div>
          </div>
        </div>
      </div>
    `;

    ChessUI.renderBoard(document.getElementById("wrap-board"), {
      fen: curPos.fen, flipped: wrapState.flipped, lastMove: curPos.lastMove,
    });

    root.querySelectorAll("#wr-yr-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { stopTimers(); wrapState.period = b.dataset.yr; renderWrappedPage(root); });
    });
    const setW = (k) => { stopTimers(); wrapState.ply = Math.max(0, Math.min(wrapState._pos.length - 1, k)); renderWrappedPage(root); };
    document.getElementById("wr-start").addEventListener("click", () => setW(0));
    document.getElementById("wr-prev").addEventListener("click", () => setW(wrapState.ply - 1));
    document.getElementById("wr-next").addEventListener("click", () => setW(wrapState.ply + 1));
    document.getElementById("wr-end").addEventListener("click", () => setW(wrapState._pos.length - 1));
    document.getElementById("wr-flip").addEventListener("click", () => { wrapState.flipped = !wrapState.flipped; renderWrappedPage(root); });
    document.getElementById("wr-play").addEventListener("click", () => {
      if (wrapState.playing) { stopTimers(); renderWrappedPage(root); }
      else { if (wrapState.ply >= wrapState._pos.length - 1) wrapState.ply = 0; wrapState.playing = true; renderWrappedPage(root); tickWrapReplay(root); }
    });
    root.querySelectorAll("[data-wply]").forEach((b) => b.addEventListener("click", () => setW(parseInt(b.dataset.wply, 10))));
  }

  function resetState() {
    stopTimers();
    const ghosts = getX().ghosts || [];
    ghostState.selectedId = ghosts.length ? (ghosts[2] || ghosts[0]).id : "";
    ghostState.game = null; ghostState.bot = null; ghostState.ghostObj = null;
    ghostState.moves = []; ghostState.sel = null; ghostState.dests = []; ghostState.lastMove = null; ghostState.over = false;
    brilState.motif = "all"; brilState.idx = 0; resetBrilMove();
    brilState.solved = loadBrilSolved();
    const dnaYears = Object.keys((getX().dna && getX().dna.radar) || {}).filter((k) => k !== "all");
    dnaState.year = "all"; dnaState.compareYear = dnaYears[0] || "none"; dnaState.mapKey = "mate_delivered";
    rivalState.tab = "most_played"; rivalState.search = ""; rivalState.replayGame = null; rivalState.ply = 0;
    wrapState.period = "all"; wrapState._cachedPeriod = null; wrapState.ply = 0;
    registerGhosts();
  }

  window.ChessExtras = {
    renderGhostPage,
    renderBrilliancePage,
    renderDnaPage,
    renderRivalsPage,
    renderWrappedPage,
    stopTimers,
    registerGhosts,
    resetState,
  };
})();
