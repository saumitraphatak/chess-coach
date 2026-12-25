/* Self-contained Chess Board SVG renderer & Interactive Chart builders */
window.ChessUI = (function () {
  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

  // Crisp Staunton-style SVG chess pieces (standard Wikimedia/Lichess proportions)
  const PIECE_SVGS = {
    wK: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="none" stroke="#111" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.63V6M20 8h5" stroke-linejoin="miter"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" fill="#fff" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" fill="#fff"/><path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0"/></g></svg>`,
    wQ: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#111" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.75"/><circle cx="14" cy="9" r="2.75"/><circle cx="22.5" cy="8" r="2.75"/><circle cx="31" cy="9" r="2.75"/><circle cx="39" cy="12" r="2.75"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" stroke-linecap="butt"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" stroke-linecap="butt"/><path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none"/></g></svg>`,
    wR: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#fff" stroke="#111" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" stroke-linecap="butt"/><path d="M34 14l-3 3H14l-3-3"/><path d="M31 17v12.5H14V17" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/><path d="M11 14h23" fill="none" stroke-linejoin="miter"/></g></svg>`,
    wB: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="none" stroke="#111" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><g fill="#fff" stroke-linecap="butt"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/></g><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" stroke-linejoin="miter"/></g></svg>`,
    wN: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="none" stroke="#111" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" fill="#fff"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" fill="#fff"/><circle cx="9.5" cy="25.5" r=".5" fill="#111"/><circle cx="15" cy="15.5" r="1" fill="#111"/></g></svg>`,
    wP: `<svg viewBox="0 0 45 45" class="piece-svg"><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="#fff" stroke="#111" stroke-width="1.5" stroke-linecap="round"/></svg>`,
    bK: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="none" stroke="#120e0a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22.5 11.63V6" stroke-linejoin="miter"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" fill="#231c17" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" fill="#231c17"/><path d="M20 8h5" stroke-linejoin="miter"/><path d="M32 29.5s8.5-4 6.03-9.65C34.15 14 25 18 22.5 24.5l.01 2.1-.01-2.1C20 18 9.906 14 6.997 19.85c-2.497 5.65 4.853 9 4.853 9M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" stroke="#e8dfd1"/></g></svg>`,
    bQ: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#231c17" stroke="#120e0a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.75"/><circle cx="14" cy="9" r="2.75"/><circle cx="22.5" cy="8" r="2.75"/><circle cx="31" cy="9" r="2.75"/><circle cx="39" cy="12" r="2.75"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" stroke-linecap="butt"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" stroke-linecap="butt"/><path d="M11 38.5a35 35 1 0 0 23 0" fill="none" stroke-linecap="butt"/><path d="M11 29a35 35 1 0 1 23 0M12.5 31.5h20M11.5 34.5a35 35 1 0 0 22 0" fill="none" stroke="#e8dfd1"/></g></svg>`,
    bR: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="#231c17" stroke="#120e0a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 39h27v-3H9v3zM12.5 32l1.5-2.5h17l1.5 2.5h-20zM12 36v-4h21v4H12z" stroke-linecap="butt"/><path d="M14 29.5v-13h17v13H14z" stroke-linecap="butt" stroke-linejoin="miter"/><path d="M14 16.5L11 14h23l-3 2.5H14zM11 14V9h4v2h5V9h5v2h5V9h4v5H11z" stroke-linecap="butt"/><path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none" stroke="#e8dfd1" stroke-width="1" stroke-linejoin="miter"/></g></svg>`,
    bB: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="none" stroke="#120e0a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><g fill="#231c17" stroke-linecap="butt"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><circle cx="22.5" cy="8" r="2.5"/></g><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" stroke="#e8dfd1" stroke-linejoin="miter"/></g></svg>`,
    bN: `<svg viewBox="0 0 45 45" class="piece-svg"><g fill="none" stroke="#120e0a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" fill="#231c17"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" fill="#231c17"/><circle cx="9.5" cy="25.5" r=".5" fill="#e8dfd1" stroke="#e8dfd1"/><circle cx="15" cy="15.5" r="1" fill="#e8dfd1" stroke="#e8dfd1"/></g></svg>`,
    bP: `<svg viewBox="0 0 45 45" class="piece-svg"><path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="#231c17" stroke="#120e0a" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  };

  function parseFEN(fen) {
    const board = {};
    const rows = fen.split(" ")[0].split("/");
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (ch >= "1" && ch <= "8") {
          c += parseInt(ch, 10);
        } else {
          const sq = FILES[c] + (8 - r);
          const color = ch === ch.toUpperCase() ? "w" : "b";
          board[sq] = color + ch.toUpperCase();
          c++;
        }
      }
    }
    return board;
  }

  function sqToCoords(sq, flipped) {
    const f = FILES.indexOf(sq[0]);
    const r = parseInt(sq[1], 10) - 1; // 0..7
    const col = flipped ? 7 - f : f;
    const row = flipped ? r : 7 - r;
    return { x: (col + 0.5) * 12.5, y: (row + 0.5) * 12.5 };
  }

  const PIECE_NAMES = {
    P: "white pawn", N: "white knight", B: "white bishop", R: "white rook", Q: "white queen", K: "white king",
    p: "black pawn", n: "black knight", b: "black bishop", r: "black rook", q: "black queen", k: "black king",
  };

  // Remember keyboard focus square across full re-renders of the board.
  let lastFocusSq = null;

  function renderBoard(container, opts) {
    const {
      fen,
      flipped = false,
      selectedSq = null,
      hintSq = null,
      highlightGood = [],
      highlightBad = [],
      legalDests = [],       // [sqName] — squares the selected piece may move to
      lastMove = null,       // {from, to} — highlight the move just played
      arrows = [],           // [{from, to, color}]
      onSquareClick = null,  // (sq, piece) => void
      onMove = null,         // (fromSq, toSq) => void  (drag-and-drop / keyboard)
      interactive = true,
    } = opts;

    const pieces = parseFEN(fen);
    const destSet = new Set(legalDests);
    container.innerHTML = "";
    container.className = "chessboard";
    container.setAttribute("role", "grid");
    container.setAttribute("aria-label", "Chess board");

    const squareEls = {};

    for (let visualRow = 0; visualRow < 8; visualRow++) {
      for (let visualCol = 0; visualCol < 8; visualCol++) {
        const fIdx = flipped ? 7 - visualCol : visualCol;
        const rNum = flipped ? visualRow + 1 : 8 - visualRow;
        const sq = FILES[fIdx] + rNum;
        const isLight = (fIdx + rNum) % 2 === 1;
        const piece = pieces[sq] || null;

        const el = document.createElement(interactive ? "button" : "div");
        el.className = "sq " + (isLight ? "light" : "dark");
        if (sq === selectedSq) el.classList.add("selected");
        if (sq === hintSq) el.classList.add("hint");
        if (highlightGood.includes(sq)) el.classList.add("good-sq");
        if (highlightBad.includes(sq)) el.classList.add("bad-sq");
        if (lastMove && (sq === lastMove.from || sq === lastMove.to)) el.classList.add("last-move");
        el.dataset.sq = sq;
        squareEls[sq] = el;

        if (interactive) {
          el.type = "button";
          el.setAttribute("role", "gridcell");
          const pieceDesc = piece ? PIECE_NAMES[piece] : "empty";
          const destDesc = destSet.has(sq) ? (piece ? ", capture available" : ", legal move") : "";
          el.setAttribute("aria-label", `${sq}, ${pieceDesc}${destDesc}`);
          el.tabIndex = sq === (lastFocusSq || selectedSq) ? 0 : -1;
        }

        if (visualRow === 7) {
          const fl = document.createElement("span");
          fl.className = "sq-coord-file";
          fl.textContent = FILES[fIdx];
          el.appendChild(fl);
        }
        if (visualCol === 0) {
          const rk = document.createElement("span");
          rk.className = "sq-coord-rank";
          rk.textContent = rNum;
          el.appendChild(rk);
        }

        if (piece) {
          el.insertAdjacentHTML("beforeend", PIECE_SVGS[piece] || "");
        }

        // Legal-move hint (shape, not just colour): dot for a quiet move, ring for a capture.
        if (destSet.has(sq)) {
          const hint = document.createElement("span");
          hint.className = "move-hint" + (piece ? " capture" : "");
          hint.setAttribute("aria-hidden", "true");
          el.appendChild(hint);
        }

        if (interactive && onSquareClick) {
          el.addEventListener("click", () => { lastFocusSq = sq; onSquareClick(sq, pieces[sq] || null); });
        }

        // Drag-and-drop
        if (interactive && onMove) {
          if (piece) {
            el.setAttribute("draggable", "true");
            el.addEventListener("dragstart", (e) => {
              e.dataTransfer.setData("text/plain", sq);
              e.dataTransfer.effectAllowed = "move";
              el.classList.add("dragging");
            });
            el.addEventListener("dragend", () => el.classList.remove("dragging"));
          }
          el.addEventListener("dragover", (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; });
          el.addEventListener("drop", (e) => {
            e.preventDefault();
            const from = e.dataTransfer.getData("text/plain");
            if (from && from !== sq) { lastFocusSq = sq; onMove(from, sq); }
          });
        }

        container.appendChild(el);
      }
    }

    // Ensure one square is always Tab-reachable (roving tabindex entry point).
    if (interactive) {
      const anyFocusable = Object.values(squareEls).some((el) => el.tabIndex === 0);
      if (!anyFocusable) {
        const entry = squareEls[selectedSq] || squareEls[lastFocusSq] || squareEls[flipped ? "e8" : "e1"] || Object.values(squareEls)[0];
        if (entry) entry.tabIndex = 0;
      }
    }

    // Keyboard: roving focus with arrow keys, Enter/Space activates (same as click).
    if (interactive && (onSquareClick || onMove)) {
      container.onkeydown = (e) => {
        const cur = document.activeElement;
        if (!cur || !cur.dataset || !cur.dataset.sq) return;
        const sq = cur.dataset.sq;
        let f = FILES.indexOf(sq[0]), r = parseInt(sq[1], 10) - 1;
        const stepF = flipped ? -1 : 1, stepR = flipped ? -1 : 1;
        if (e.key === "ArrowRight") f += stepF;
        else if (e.key === "ArrowLeft") f -= stepF;
        else if (e.key === "ArrowUp") r += stepR;
        else if (e.key === "ArrowDown") r -= stepR;
        else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          lastFocusSq = sq;
          if (onSquareClick) onSquareClick(sq, pieces[sq] || null);
          return;
        } else return;
        e.preventDefault();
        if (f < 0 || f > 7 || r < 0 || r > 7) return;
        const next = FILES[f] + (r + 1);
        if (squareEls[next]) { lastFocusSq = next; container.querySelectorAll(".sq").forEach((s) => (s.tabIndex = -1)); squareEls[next].tabIndex = 0; squareEls[next].focus(); }
      };
      // Restore keyboard focus position after a full re-render.
      if (lastFocusSq && squareEls[lastFocusSq] && document.querySelector(".trainer-grid")) {
        // only auto-refocus if the board already had focus within it
        const active = document.activeElement;
        if (active && active.classList && active.classList.contains("sq")) squareEls[lastFocusSq].focus();
      }
    }

    if (arrows.length > 0) {
      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 100 100");
      svg.setAttribute("class", "board-arrow-layer");

      const defs = document.createElementNS(svgNS, "defs");
      arrows.forEach((a, idx) => {
        const marker = document.createElementNS(svgNS, "marker");
        marker.setAttribute("id", `ah-${idx}`);
        marker.setAttribute("markerWidth", "4");
        marker.setAttribute("markerHeight", "4");
        marker.setAttribute("refX", "2.6");
        marker.setAttribute("refY", "2");
        marker.setAttribute("orient", "auto");
        const poly = document.createElementNS(svgNS, "polygon");
        poly.setAttribute("points", "0 0, 4 2, 0 4");
        poly.setAttribute("fill", a.color);
        marker.appendChild(poly);
        defs.appendChild(marker);
      });
      svg.appendChild(defs);

      arrows.forEach((a, idx) => {
        const p1 = sqToCoords(a.from, flipped);
        const p2 = sqToCoords(a.to, flipped);
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy) || 1;
        const endX = p2.x - (dx / len) * 2.2;
        const endY = p2.y - (dy / len) * 2.2;

        const line = document.createElementNS(svgNS, "line");
        line.setAttribute("x1", p1.x);
        line.setAttribute("y1", p1.y);
        line.setAttribute("x2", endX);
        line.setAttribute("y2", endY);
        line.setAttribute("stroke", a.color);
        line.setAttribute("stroke-width", "2.2");
        line.setAttribute("stroke-opacity", "0.86");
        line.setAttribute("stroke-linecap", "round");
        line.setAttribute("marker-end", `url(#ah-${idx})`);
        svg.appendChild(line);
      });
      container.appendChild(svg);
    }
  }

  // Interactive SVG Rating Line Chart
  function renderRatingChart(container, history, color = "#6db36b") {
    if (!history || history.length < 2) {
      container.innerHTML = `<div class="card-note">Not enough monthly data points for a chart.</div>`;
      return;
    }

    const W = 720, H = 220, padL = 48, padR = 18, padT = 18, padB = 30;
    const ratings = history.map((d) => d.end_rating);
    const minR = Math.floor((Math.min(...ratings) - 50) / 50) * 50;
    const maxR = Math.ceil((Math.max(...ratings) + 50) / 50) * 50;
    const spanR = Math.max(maxR - minR, 100);

    const xOf = (i) => padL + (i / (history.length - 1)) * (W - padL - padR);
    const yOf = (r) => padT + (1 - (r - minR) / spanR) * (H - padT - padB);

    let pathD = "";
    history.forEach((d, i) => {
      pathD += (i === 0 ? "M" : "L") + xOf(i).toFixed(1) + "," + yOf(d.end_rating).toFixed(1) + " ";
    });
    const areaD = pathD + `L${xOf(history.length - 1).toFixed(1)},${H - padB} L${xOf(0).toFixed(1)},${H - padB} Z`;

    const gridLines = [];
    const step = spanR > 800 ? 250 : spanR > 400 ? 150 : 100;
    for (let v = minR; v <= maxR; v += step) {
      const y = yOf(v);
      gridLines.push(`
        <line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(212,168,83,0.13)" stroke-dasharray="3 3"/>
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#8c8173">${v}</text>
      `);
    }

    // X-axis year labels
    const xLabels = [];
    const stepX = Math.max(1, Math.floor(history.length / 7));
    for (let i = 0; i < history.length; i += stepX) {
      xLabels.push(`<text x="${xOf(i)}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#8c8173">${history[i].month}</text>`);
    }

    // Peak point
    let peakIdx = 0;
    history.forEach((d, i) => { if (d.end_rating > history[peakIdx].end_rating) peakIdx = i; });

    const gradId = "rg-" + Math.random().toString(36).slice(2, 7);
    const dots = history.map((d, i) => `
      <circle cx="${xOf(i).toFixed(1)}" cy="${yOf(d.end_rating).toFixed(1)}" r="4.5"
        fill="${i === peakIdx ? "#d4a853" : color}" fill-opacity="${i === peakIdx ? "1" : "0"}"
        stroke="#14110e" stroke-width="${i === peakIdx ? "1.5" : "0"}"
        class="chart-dot" data-idx="${i}" style="cursor:pointer"/>
    `).join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="${color}" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        ${gridLines.join("")}
        ${xLabels.join("")}
        <path d="${areaD}" fill="url(#${gradId})"/>
        <path d="${pathD}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round"/>
        ${dots}
      </svg>
    `;

    const tooltip = document.getElementById("chart-tooltip");
    container.querySelectorAll(".chart-dot").forEach((dot) => {
      dot.addEventListener("mouseenter", (e) => {
        const d = history[parseInt(dot.dataset.idx, 10)];
        dot.setAttribute("fill-opacity", "1");
        tooltip.innerHTML = `
          <div style="font-weight:700;margin-bottom:2px">${d.month}</div>
          <div>End Rating: <strong>${d.end_rating}</strong> (Peak ${d.max_rating})</div>
          <div>Games: ${d.games} • Win Rate: ${d.win_rate}%</div>
        `;
        tooltip.classList.remove("hidden");
      });
      dot.addEventListener("mousemove", (e) => {
        tooltip.style.left = (e.clientX + 14) + "px";
        tooltip.style.top = (e.clientY - 12) + "px";
      });
      dot.addEventListener("mouseleave", () => {
        const idx = parseInt(dot.dataset.idx, 10);
        if (idx !== peakIdx) dot.setAttribute("fill-opacity", "0");
        tooltip.classList.add("hidden");
      });
    });
  }

  // ==================== Tactile Chess Audio (Web Audio API, zero assets) ====================
  let audioCtx = null;
  let soundMuted = (() => { try { return localStorage.getItem("cc_sound_muted") === "1"; } catch (e) { return false; } })();

  function isSoundEnabled() { return !soundMuted; }
  function setSoundEnabled(enabled) {
    soundMuted = !enabled;
    try { localStorage.setItem("cc_sound_muted", soundMuted ? "1" : "0"); } catch (e) { /* ignore */ }
  }

  function getAudioCtx() {
    if (typeof window === "undefined") return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) {
      try { audioCtx = new AC(); } catch (e) { return null; }
    }
    if (audioCtx.state === "suspended") {
      try { audioCtx.resume(); } catch (e) { /* ignore */ }
    }
    return audioCtx;
  }

  function playTone(ctx, freq, dur, gainVal, type, delay, endFreq) {
    const now = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || "triangle";
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  function playSound(kind) {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try {
        if (kind === "mate") navigator.vibrate([30, 40, 30, 40, 50]);
        else if (kind === "check") navigator.vibrate([18, 36, 18]);
        else if (kind === "capture") navigator.vibrate(20);
        else if (kind === "castle") navigator.vibrate([12, 28, 12]);
        else navigator.vibrate(8);
      } catch (e) { /* ignore vibration errors */ }
    }
    if (soundMuted) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      if (kind === "capture") {
        playTone(ctx, 210, 0.085, 0.22, "triangle", 0, 72);
        playTone(ctx, 420, 0.045, 0.09, "sine", 0.01, 140);
      } else if (kind === "castle") {
        playTone(ctx, 240, 0.06, 0.16, "triangle", 0, 110);
        playTone(ctx, 290, 0.07, 0.16, "triangle", 0.085, 125);
      } else if (kind === "check") {
        playTone(ctx, 520, 0.09, 0.15, "sine", 0, 660);
        playTone(ctx, 780, 0.12, 0.11, "sine", 0.04, 740);
      } else if (kind === "mate") {
        playTone(ctx, 392, 0.16, 0.16, "triangle", 0);
        playTone(ctx, 494, 0.18, 0.15, "triangle", 0.09);
        playTone(ctx, 587, 0.28, 0.18, "triangle", 0.18);
      } else {
        playTone(ctx, 260, 0.06, 0.15, "triangle", 0, 95);
      }
    } catch (e) { /* ignore audio errors */ }
  }

  function soundForSan(san) {
    if (!san) return "move";
    if (san.includes("#")) return "mate";
    if (san.includes("+")) return "check";
    if (san.startsWith("O-O")) return "castle";
    if (san.includes("x")) return "capture";
    return "move";
  }

  // ==================== Material & Captured Pieces Helper ====================
  const START_COUNTS = { P: 8, N: 2, B: 2, R: 2, Q: 1 };
  const MAT_VALS = { P: 1, N: 3, B: 3, R: 5, Q: 9 };
  const CAP_ORDER = ["Q", "R", "B", "N", "P"];
  const PIECE_GLYPH = {
    wQ: "♕", wR: "♖", wB: "♗", wN: "♘", wP: "♙",
    bQ: "♛", bR: "♜", bB: "♝", bN: "♞", bP: "♟",
  };

  function materialDiff(fen) {
    const wCur = { P: 0, N: 0, B: 0, R: 0, Q: 0 };
    const bCur = { P: 0, N: 0, B: 0, R: 0, Q: 0 };
    const placement = (fen || "").split(" ")[0] || "";
    for (const ch of placement) {
      if (wCur[ch] != null) wCur[ch]++;
      else if (bCur[ch.toUpperCase()] != null && ch === ch.toLowerCase()) bCur[ch.toUpperCase()]++;
    }
    const capturedByWhite = [];
    const capturedByBlack = [];
    let wMat = 0, bMat = 0;
    for (const p of CAP_ORDER) {
      wMat += wCur[p] * MAT_VALS[p];
      bMat += bCur[p] * MAT_VALS[p];
      const missB = Math.max(0, START_COUNTS[p] - bCur[p]);
      const missW = Math.max(0, START_COUNTS[p] - wCur[p]);
      for (let i = 0; i < missB; i++) capturedByWhite.push("b" + p);
      for (let i = 0; i < missW; i++) capturedByBlack.push("w" + p);
    }
    const diff = wMat - bMat;
    return {
      capturedByWhite,
      capturedByBlack,
      byWhite: capturedByWhite,
      byBlack: capturedByBlack,
      whiteAdv: diff > 0 ? diff : 0,
      blackAdv: diff < 0 ? -diff : 0,
    };
  }

  function renderCapturedHtml(pieceCodes, adv) {
    const list = Array.isArray(pieceCodes) ? pieceCodes : [];
    const glyphs = list.map((c) => `<span class="cap-piece">${PIECE_GLYPH[c] || ""}</span>`).join("");
    const badge = adv > 0 ? `<span class="cap-adv">+${adv}</span>` : "";
    return `<span class="cap-strip">${glyphs}${badge}</span>`;
  }

  return {
    parseFEN,
    renderBoard,
    renderRatingChart,
    playSound,
    soundForSan,
    isSoundEnabled,
    setSoundEnabled,
    materialDiff,
    renderCapturedHtml,
  };
})();
