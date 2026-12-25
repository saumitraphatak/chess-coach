/* ===================================================================
   Essential Endgame Lab — standalone, interactive endgame trainer.
   Rating-banded theoretical drills (Lucena, Philidor, Vančura,
   opposition, pawn breakthroughs, rook cutoffs, box checkmates).
   100% offline, uses MiniChess + ChessUI + safeStore.
   =================================================================== */
(function () {
  "use strict";

  const DRILLS = [
    {
      id: "lucena-bridge",
      band: "1800–2100+",
      category: "Rook Endgame",
      goal: "Win",
      side: "w",
      title: "Lucena Position — Build the Bridge",
      fen: "4K3/4P1k1/8/8/8/8/1r6/3R4 w - - 0 1",
      keySan: "Rd4",
      keyMoves: ["d1d4"],
      hint: "Lift your rook to the 4th rank so you can later shield your king from vertical checks after stepping out.",
      explain: "1. Rd4! prepares the classic 4th-rank 'bridge.' After Kd7-e6, when Black checks from behind on the e-file or d-file, your rook slides in to block with Re4 / Rd4 and the e7 pawn promotes.",
      source: "Lucena (1497) — #1 must-know rook endgame",
    },
    {
      id: "philidor-6th",
      band: "1800–2100+",
      category: "Rook Endgame",
      goal: "Draw",
      side: "b",
      title: "Philidor Defense — Hold the 6th Rank",
      fen: "4k3/R7/8/4PK2/8/8/8/r7 b - - 0 1",
      keySan: "Ra6",
      keyMoves: ["a1a6"],
      hint: "Place your rook horizontally to build a wall that keeps White's king from stepping in front of the pawn.",
      explain: "1...Ra6! cuts off the White king on the 6th rank (your 3rd rank). White's only way forward is pushing 2. e6, after which you immediately drop to the back rank (2...Ra1!) and check from behind forever.",
      source: "Philidor (1777) — essential drawing technique",
    },
    {
      id: "vancura-side",
      band: "1800–2100+",
      category: "Rook Endgame",
      goal: "Draw",
      side: "b",
      title: "Vančura Position — Side Attack",
      fen: "R7/6k1/P7/8/8/8/5r2/1K6 b - - 0 1",
      keySan: "Rf6",
      keyMoves: ["f2f6"],
      hint: "When the enemy pawn is a rook pawn on the 6th rank, attack it from the side instead of getting trapped passively.",
      explain: "1...Rf6! keeps the rook active on the 6th rank, pinning down the a6-pawn and preparing endless side checks whenever White's king tries to approach the pawn.",
      source: "Vančura (1924) — rook pawn defense",
    },
    {
      id: "pawn-breakthrough",
      band: "1400–1800",
      category: "King & Pawn",
      goal: "Win",
      side: "w",
      title: "3 vs. 3 Pawn Breakthrough",
      fen: "8/5ppp/8/5PPP/8/8/8/4K2k w - - 0 1",
      keySan: "g6",
      keyMoves: ["g5g6"],
      hint: "Sacrifice the center pawn of your trio to shatter Black's pawn chain and create an unstoppable passer.",
      explain: "1. g6! breaks the defense. If 1...hxg6 2. f6! gxf6 3. h6 and the h-pawn queens. If 1...fxg6 2. h6! gxh6 3. f6 and the f-pawn queens.",
      source: "Classic tactical endgame study",
    },
    {
      id: "rook-cutoff",
      band: "1400–1800",
      category: "Rook Endgame",
      goal: "Win",
      side: "w",
      title: "Cut Off the Enemy King",
      fen: "8/8/8/3pk3/8/8/R7/3K4 w - - 0 1",
      keySan: "Re2+",
      keyMoves: ["a2e2"],
      hint: "Check the king away from its central pawn so your own king can gain ground.",
      explain: "1. Re2+! drives the Black king back and keeps your rook active on an open file, stopping Black's king from escorting the d-pawn smoothly.",
      source: "Tarrasch / Rubinstein rook principles",
    },
    {
      id: "kp-opposition",
      band: "<1400",
      category: "King & Pawn",
      goal: "Win",
      side: "w",
      title: "Direct Opposition",
      fen: "8/3k4/8/8/3PK3/8/8/8 w - - 0 1",
      keySan: "Kd5",
      keyMoves: ["e4d5"],
      hint: "Step directly across from the enemy king with one empty square between you — force them to step aside.",
      explain: "1. Kd5! seizes direct opposition on the d-file. Because Black must move first, they are forced to yield the e6 or c6 square, letting your king infiltrate ahead of the pawn.",
      source: "Fundamental K+P theory",
    },
    {
      id: "kq-box",
      band: "<1400",
      category: "Basic Mate",
      goal: "Mate",
      side: "w",
      title: "Queen vs. King — Shrink the Box",
      fen: "8/8/8/4k3/8/8/8/Q3K3 w - - 0 1",
      keySan: "Qa4",
      keyMoves: ["a1a4"],
      hint: "Put your queen a knight's move away or on the rank right below the Black king to shrink the box.",
      explain: "Moves like 1. Qa4 (or 1. Qa5+) immediately restrict the Black king's escape squares. Avoid random checks; tighten the box step by step until your king arrives to deliver mate.",
      source: "Beginner checkmate fundamentals",
    },
    {
      id: "kr-box",
      band: "<1400",
      category: "Basic Mate",
      goal: "Mate",
      side: "w",
      title: "Rook vs. King — Build a Fence",
      fen: "8/8/8/4k3/8/8/8/R3K3 w - - 0 1",
      keySan: "Ra4",
      keyMoves: ["a1a4"],
      hint: "Slice the board horizontally right beneath the Black king to trap it on the upper half.",
      explain: "1. Ra4! builds a horizontal fence along the 4th rank, cutting the Black king off from half the board. Then march your king up to force the enemy king to the edge.",
      source: "Beginner checkmate fundamentals",
    },
  ];

  const BANDS = ["all", "<1400", "1400–1800", "1800–2100+"];

  const state = {
    band: "all",
    idx: 0,
    fen: DRILLS[0].fen,
    selectedSq: null,
    hintShown: false,
    solved: false,
    playOut: false,
    feedback: null,
    lastMove: null,
    flipped: false,
    mastered: {},
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function storageKey() {
    const f = window.CHESS_DATA && window.CHESS_DATA.full;
    const uname = (f && (f.username || (f.profile && f.profile.username))) || "saumitraphatak";
    return uname.toLowerCase() === "saumitraphatak" ? "cc_endgames_mastered" : `cc_endgames_mastered_${uname.toLowerCase()}`;
  }

  function loadMastered() {
    try {
      const store = window.safeStore || window.localStorage;
      const raw = JSON.parse(store.getItem(storageKey()) || "{}");
      state.mastered = (raw && typeof raw === "object") ? raw : {};
    } catch (e) { state.mastered = {}; }
  }

  function saveMastered() {
    try {
      const store = window.safeStore || window.localStorage;
      store.setItem(storageKey(), JSON.stringify(state.mastered));
    } catch (e) { /* ignore */ }
  }

  function detectUserBand() {
    const f = window.CHESS_DATA && window.CHESS_DATA.full;
    if (!f || !f.formats) return "1800–2100+";
    const rp = f.formats.rapid || {};
    const bl = f.formats.blitz || {};
    const bu = f.formats.bullet || {};
    const top = [["rapid", rp], ["blitz", bl], ["bullet", bu]].sort((a, b) => (b[1].games || 0) - (a[1].games || 0))[0][1];
    const r = top.current_rating || rp.current_rating || bl.current_rating || 1500;
    if (r < 1400) return "<1400";
    if (r < 1800) return "1400–1800";
    return "1800–2100+";
  }

  function filteredDrills() {
    if (state.band === "all") return DRILLS;
    return DRILLS.filter((d) => d.band === state.band);
  }

  function loadDrill(idx) {
    const list = filteredDrills();
    if (!list.length) return;
    state.idx = ((idx % list.length) + list.length) % list.length;
    const d = list[state.idx];
    state.fen = d.fen;
    state.selectedSq = null;
    state.hintShown = false;
    state.solved = false;
    state.playOut = false;
    state.feedback = null;
    state.lastMove = null;
    state.flipped = d.side === "b";
  }

  function botReply(root) {
    const g = new MiniChess(state.fen);
    const moves = g.legalMoves ? g.legalMoves() : [];
    if (!moves.length) return;
    let chosen = moves[Math.floor(Math.random() * moves.length)];
    // Simple reasonable reply via ChessBots eval if present
    if (window.ChessBots && window.ChessBots.evalBoard) {
      let bestScore = g.turn === "w" ? -1e9 : 1e9;
      for (const mv of moves.slice(0, 24)) {
        const g2 = new MiniChess(state.fen);
        g2.move(mv);
        const sc = window.ChessBots.evalBoard(g2);
        if ((g.turn === "w" && sc > bestScore) || (g.turn === "b" && sc < bestScore)) {
          bestScore = sc;
          chosen = mv;
        }
      }
    }
    const m = g.move(chosen);
    if (m) {
      state.fen = g.fen();
      state.lastMove = { from: m.fromName, to: m.toName };
      renderPage(root);
    }
  }

  function handleMove(from, to, root) {
    const list = filteredDrills();
    const d = list[state.idx];
    if (!d) return;
    const g = new MiniChess(state.fen);
    if (!g.isLegal(from, to)) {
      state.selectedSq = null;
      renderPage(root);
      return;
    }
    const m = g.move(from + to);
    if (!m) return;
    state.lastMove = { from, to };
    state.selectedSq = null;

    if (state.playOut) {
      state.fen = g.fen();
      if (g.isCheckmate && g.isCheckmate()) {
        state.feedback = { type: "success", html: "<strong>✅ Checkmate!</strong> Clean finish." };
        renderPage(root);
        return;
      }
      renderPage(root);
      setTimeout(() => botReply(root), 320);
      return;
    }

    const uci = from + to;
    const isKey = d.keyMoves.includes(uci) || m.san.replace(/[+#]/g, "") === d.keySan.replace(/[+#]/g, "");
    if (isKey) {
      state.fen = g.fen();
      state.solved = true;
      state.mastered[d.id] = true;
      saveMastered();
      state.feedback = {
        type: "success",
        html: `<strong>✅ Spot on — ${esc(m.san)}!</strong><br/><span style="opacity:0.92">${esc(d.explain)}</span>`,
      };
    } else {
      state.feedback = {
        type: "error",
        html: `<strong>Not ${esc(m.san)}.</strong> That's legal, but it misses the textbook idea. Try again or click <strong>Hint</strong>.`,
      };
    }
    renderPage(root);
  }

  function renderPage(root) {
    if (!root) return;
    loadMastered();
    const userBand = detectUserBand();
    const list = filteredDrills();
    if (state.idx >= list.length) loadDrill(0);
    const d = list[state.idx];
    const masteredCnt = DRILLS.filter((x) => state.mastered[x.id]).length;
    const g = new MiniChess(state.fen);
    const legalDests = state.selectedSq ? g.legalDestinations(state.selectedSq).map((x) => x.to) : [];
    const myPrefix = g.turn || (d ? d.side : "w");
    const arrows = [];
    if (state.hintShown && d && !state.solved) {
      const km = d.keyMoves[0];
      if (km && km.length >= 4) arrows.push({ from: km.slice(0, 2), to: km.slice(2, 4), color: "#d4a853" });
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">♟️ Essential Endgame Lab</h1>
          <p class="page-subtitle">
            Interactive textbook drills ranked by rating band — recommended for you: <span class="tag warn">${esc(userBand)}</span>
            <span style="margin-left:8px;color:var(--text-muted)">Mastered: <strong>${masteredCnt} / ${DRILLS.length}</strong></span>
          </p>
        </div>
        <div class="seg-group" id="eg-band-seg">
          ${BANDS.map((b) => `<button class="seg-btn ${state.band === b ? "active" : ""}" data-band="${esc(b)}">${b === "all" ? "All Bands" : esc(b)}</button>`).join("")}
        </div>
      </div>

      ${!d ? `<div class="card">No endgame drills in this band.</div>` : `
      <div class="trainer-grid">
        <div class="board-shell">
          <div class="board-top-bar">
            <span><strong>${esc(d.category)}</strong> • Goal: <strong>${esc(d.goal)}</strong></span>
            <span class="tag ${state.mastered[d.id] ? "good" : "info"}">${state.mastered[d.id] ? "✅ Mastered" : esc(d.band)}</span>
          </div>
          <div id="eg-board"></div>
          <div class="board-bottom-bar">
            <span>${myPrefix === "w" ? "White to move" : "Black to move"}</span>
            <span>
              <button class="btn tiny" id="eg-flip">⇅ Flip</button>
              <button class="btn tiny" id="eg-reset">↺ Reset</button>
            </span>
          </div>
        </div>

        <div class="card" style="margin-bottom:0">
          <div class="card-header">
            <h2 class="card-title" style="margin:0">${esc(d.title)}</h2>
            <span class="card-note">${state.idx + 1} / ${list.length}</span>
          </div>
          <p class="card-note" style="margin:0 0 12px">${esc(d.source)}</p>

          ${state.feedback ? `<div class="feedback-box ${state.feedback.type}">${state.feedback.html}</div>` : `
            <div class="feedback-box">
              Find the key move for <strong>${d.side === "w" ? "White" : "Black"}</strong> to <strong>${esc(d.goal.toLowerCase())}</strong> this theoretical endgame.
            </div>
          `}

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 16px">
            ${!state.solved ? `<button class="btn amber" id="eg-hint">💡 Hint</button>` : ""}
            ${state.solved && !state.playOut ? `<button class="btn" id="eg-playout">🤖 Play It Out</button>` : ""}
            <button class="btn primary" id="eg-next">Next Drill →</button>
          </div>

          <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px">
            Drill Library (${list.length})
          </div>
          <div class="puzzle-list-mini">
            ${list.map((item, i) => `
              <button class="puzzle-row-btn ${i === state.idx ? "active" : ""} ${state.mastered[item.id] ? "solved" : ""}" data-eg-idx="${i}">
                <span>${state.mastered[item.id] ? "✅ " : ""}${esc(item.title)}</span>
                <span style="color:var(--text-dim)">${esc(item.band)} • ${esc(item.goal)}</span>
              </button>
            `).join("")}
          </div>
        </div>
      </div>`}
    `;

    root.querySelectorAll("#eg-band-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        state.band = b.dataset.band;
        loadDrill(0);
        renderPage(root);
      });
    });

    if (!d) return;

    ChessUI.renderBoard(document.getElementById("eg-board"), {
      fen: state.fen,
      flipped: state.flipped,
      selectedSq: state.selectedSq,
      legalDests,
      lastMove: state.lastMove,
      arrows,
      onSquareClick: (sq, piece) => {
        if (state.solved && !state.playOut) return;
        if (!state.selectedSq) {
          if (piece && piece.startsWith(myPrefix)) { state.selectedSq = sq; renderPage(root); }
          return;
        }
        if (sq === state.selectedSq) { state.selectedSq = null; renderPage(root); return; }
        if (piece && piece.startsWith(myPrefix)) { state.selectedSq = sq; renderPage(root); return; }
        handleMove(state.selectedSq, sq, root);
      },
      onMove: (from, to) => {
        if (state.solved && !state.playOut) return;
        const piece = g.get(from);
        if (!piece || !piece.startsWith(myPrefix)) return;
        handleMove(from, to, root);
      },
    });

    const flipBtn = document.getElementById("eg-flip");
    if (flipBtn) flipBtn.addEventListener("click", () => { state.flipped = !state.flipped; renderPage(root); });
    const resetBtn = document.getElementById("eg-reset");
    if (resetBtn) resetBtn.addEventListener("click", () => { loadDrill(state.idx); renderPage(root); });
    const hintBtn = document.getElementById("eg-hint");
    if (hintBtn) hintBtn.addEventListener("click", () => {
      state.hintShown = true;
      state.feedback = { type: "info", html: `<strong>💡 Hint:</strong> ${esc(d.hint)}` };
      renderPage(root);
    });
    const playOutBtn = document.getElementById("eg-playout");
    if (playOutBtn) playOutBtn.addEventListener("click", () => {
      state.playOut = true;
      state.feedback = { type: "info", html: `<strong>🤖 Practice Mode:</strong> Play out the rest of the endgame from here!` };
      renderPage(root);
      if (g.turn !== d.side) setTimeout(() => botReply(root), 320);
    });
    const nextBtn = document.getElementById("eg-next");
    if (nextBtn) nextBtn.addEventListener("click", () => { loadDrill(state.idx + 1); renderPage(root); });
    root.querySelectorAll("[data-eg-idx]").forEach((b) => {
      b.addEventListener("click", () => { loadDrill(parseInt(b.dataset.egIdx, 10)); renderPage(root); });
    });
  }

  function resetState() {
    state.band = "all";
    loadDrill(0);
    loadMastered();
  }

  window.ChessEndgames = { renderPage, resetState, DRILLS };
})();
