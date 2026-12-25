/* ===================================================================
   Grandmaster Salon Cinema — procedural 60fps HTML5 Canvas mini-movies
   for the Chess Coach home page.
   3 looping films in the warm obsidian/brass salon palette:
     I.   The Opera Game (dramatic miniature w/ golden capture arcs)
     II.  The Lucena Bridge (candlelit endgame geometry)
     III. Grandmaster Geometry (kinetic knight-tour constellations)
   100% offline, zero external video files, auto-pauses off Overview.
   Mounts via MutationObserver so app.js needs zero changes.
   =================================================================== */
(function () {
  "use strict";

  const PALETTE = {
    bg0: "#0c0a08",
    bg1: "#1a140f",
    gold: "#d4a853",
    goldBright: "#f3d186",
    goldSoft: "rgba(212,168,83,0.18)",
    ivory: "#efe4cf",
    lightSq: "#2d241b",
    darkSq: "#16120e",
    rose: "#e06c75",
    emerald: "#6db36b",
  };

  const PIECE_GLYPH = {
    K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
    k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟",
  };

  const FILMS = [
    {
      id: "opera",
      title: "I. The Immortal Spark",
      subtitle: "Morphy's Opera Game (Paris, 1858)",
      durationSec: 26,
      moves: [
        "e4", "e5", "Nf3", "d6", "d4", "Bg4", "dxe5", "Bxf3", "Qxf3", "dxe5",
        "Bc4", "Nf6", "Qb3", "Qe7", "Nc3", "c6", "Bg5", "b5", "Nxb5", "cxb5",
        "Bxb5+", "Nbd7", "O-O-O", "Rd8", "Rxd7", "Rxd7", "Rd1", "Qe6",
        "Bxd7+", "Nxd7", "Qb8+", "Nxb8", "Rd8#",
      ],
      startFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
    },
    {
      id: "lucena",
      title: "II. Candlelight Bridge",
      subtitle: "The Lucena Position — Classic Endgame Geometry",
      durationSec: 18,
      moves: ["Rd4", "Rb8+", "Kd7", "Rb7+", "Ke6", "Rb6+", "Ke5", "Rb5+", "Ke4", "Rb8", "Rd8"],
      startFen: "4K3/4P1k1/8/8/8/8/1r6/3R4 w - - 0 1",
      overlay: "bridge",
    },
    {
      id: "geometry",
      title: "III. Grandmaster Geometry",
      subtitle: "Knight-Tour Constellations & Diagonal Lattices",
      durationSec: 24,
    },
  ];

  // Build knight tour path (closed-ish scenic 24-square loop on 8x8)
  const KNIGHT_TOUR = [
    [0, 0], [1, 2], [2, 4], [0, 5], [1, 7], [3, 6], [5, 7], [7, 6],
    [6, 4], [7, 2], [5, 1], [3, 0], [2, 2], [4, 3], [6, 2], [5, 4],
    [3, 5], [1, 4], [0, 2], [2, 1], [4, 0], [6, 1], [7, 3], [5, 2],
    [4, 4], [2, 5], [0, 6], [1, 4], [3, 3], [4, 1], [2, 0], [0, 1],
  ];

  function parseFenBoard(fen) {
    const out = {};
    const rows = fen.split(" ")[0].split("/");
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (ch >= "1" && ch <= "8") c += parseInt(ch, 10);
        else {
          out[`${c},${r}`] = ch;
          c++;
        }
      }
    }
    return out;
  }

  function sqToRC(sq) {
    return [sq.charCodeAt(0) - 97, 8 - parseInt(sq[1], 10)];
  }

  function buildFrames(film) {
    if (!film.moves || typeof MiniChess === "undefined") return [];
    const g = new MiniChess(film.startFen);
    const frames = [{ board: parseFenBoard(g.fen()), san: "Opening", from: null, to: null, piece: null, cap: false, mate: false }];
    for (const san of film.moves) {
      const m = g.moveSan(san);
      if (!m) break;
      const from = sqToRC(m.fromName);
      const to = sqToRC(m.toName);
      const piece = frames[frames.length - 1].board[`${from[0]},${from[1]}`] || null;
      frames.push({
        board: parseFenBoard(g.fen()),
        san: m.san,
        from,
        to,
        piece,
        cap: m.san.includes("x"),
        mate: m.san.includes("#"),
        check: m.san.includes("+"),
      });
    }
    return frames;
  }

  const state = {
    filmIdx: 0,
    playing: true,
    expanded: false,
    collapsed: (() => { try { return (window.safeStore || localStorage).getItem("cc_cinema_collapsed") === "1"; } catch (e) { return false; } })(),
    t: 0,
    lastTs: 0,
    rafId: null,
    canvas: null,
    ctx: null,
    width: 960,
    height: 290,
    motes: [],
    sparks: [],
    framesCache: {},
    lastFrameKey: null,
  };

  function initMotes() {
    state.motes = Array.from({ length: 44 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.7 + Math.random() * 1.9,
      vy: 0.008 + Math.random() * 0.02,
      vx: (Math.random() - 0.5) * 0.008,
      a: 0.14 + Math.random() * 0.34,
      p: Math.random() * Math.PI * 2,
    }));
  }
  initMotes();

  function spawnSparks(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 95;
      state.sparks.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 16,
        life: 0,
        maxLife: 0.55 + Math.random() * 0.55,
        r: 1.2 + Math.random() * 2.4,
        color,
      });
    }
  }

  // Project board coordinates (c, r in [0..8]) onto a sleek tilted perspective stage
  function project(c, r, cx, cy, halfW, depth, tilt) {
    const nx = (c - 4) / 4; // -1..1
    const ny = (r - 4) / 4; // -1..1 (top = -1, bottom = 1)
    const pScale = 1 / (1 - ny * tilt);
    const x = cx + nx * halfW * pScale;
    const y = cy + ny * depth * pScale;
    return [x, y, pScale];
  }

  function easeOutCubic(u) {
    return 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
  }

  function drawBackdrop(ctx, w, h, time) {
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.32, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    bg.addColorStop(0, "#241b12");
    bg.addColorStop(0.55, "#15110d");
    bg.addColorStop(1, "#090706");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Sweeping candlelight beam
    const sweepX = w * (0.5 + Math.sin(time * 0.28) * 0.18);
    const beam = ctx.createRadialGradient(sweepX, h * 0.18, 10, sweepX, h * 0.45, w * 0.42);
    beam.addColorStop(0, "rgba(243,209,134,0.16)");
    beam.addColorStop(0.5, "rgba(212,168,83,0.05)");
    beam.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = beam;
    ctx.fillRect(0, 0, w, h);
  }

  function drawMotesAndSparks(ctx, w, h, dt, time) {
    for (const m of state.motes) {
      m.y -= m.vy * dt;
      m.x += (m.vx + Math.sin(time * 0.7 + m.p) * 0.004) * dt;
      if (m.y < -0.04) { m.y = 1.04; m.x = Math.random(); }
      if (m.x < -0.04) m.x = 1.04;
      if (m.x > 1.04) m.x = -0.04;
      const alpha = m.a * (0.65 + 0.35 * Math.sin(time * 1.8 + m.p));
      ctx.fillStyle = `rgba(243,209,134,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(m.x * w, m.y * h, m.r, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = state.sparks.length - 1; i >= 0; i--) {
      const sp = state.sparks[i];
      sp.life += dt;
      if (sp.life >= sp.maxLife) { state.sparks.splice(i, 1); continue; }
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 65 * dt;
      const a = 1 - sp.life / sp.maxLife;
      ctx.fillStyle = sp.color.replace("ALPHA", (a * 0.9).toFixed(3));
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sp.r * a, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawBoardFilm(ctx, w, h, dt, film) {
    if (!state.framesCache[film.id]) state.framesCache[film.id] = buildFrames(film);
    const frames = state.framesCache[film.id];
    if (!frames.length) return;

    const totalMoves = frames.length;
    const cycleT = (state.t % film.durationSec) / film.durationSec;
    const floatIdx = cycleT * totalMoves;
    const idx = Math.min(totalMoves - 1, Math.floor(floatIdx));
    const frac = floatIdx - idx;
    const cur = frames[idx];
    const prev = idx > 0 ? frames[idx - 1] : cur;

    const cx = w * 0.62;
    const cy = h * 0.56;
    const halfW = Math.min(w * 0.25, h * 0.62);
    const depth = halfW * 0.56;
    const tilt = 0.24;

    // Subtle brass frame glow under board
    const [blx, bly] = project(0, 8, cx, cy, halfW + 10, depth + 6, tilt);
    const [brx, bry] = project(8, 8, cx, cy, halfW + 10, depth + 6, tilt);
    const [tlx, tly] = project(0, 0, cx, cy, halfW + 10, depth + 6, tilt);
    const [trx, try_] = project(8, 0, cx, cy, halfW + 10, depth + 6, tilt);
    ctx.beginPath();
    ctx.moveTo(tlx, tly); ctx.lineTo(trx, try_); ctx.lineTo(brx, bry); ctx.lineTo(blx, bly); ctx.closePath();
    ctx.fillStyle = "rgba(10,8,6,0.9)";
    ctx.fill();
    ctx.strokeStyle = "rgba(212,168,83,0.45)";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Draw 64 perspective squares
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p0 = project(c, r, cx, cy, halfW, depth, tilt);
        const p1 = project(c + 1, r, cx, cy, halfW, depth, tilt);
        const p2 = project(c + 1, r + 1, cx, cy, halfW, depth, tilt);
        const p3 = project(c, r + 1, cx, cy, halfW, depth, tilt);
        const isLight = (r + c) % 2 === 0;
        const isFrom = cur.from && cur.from[0] === c && cur.from[1] === r;
        const isTo = cur.to && cur.to[0] === c && cur.to[1] === r;
        ctx.beginPath();
        ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.lineTo(p3[0], p3[1]); ctx.closePath();
        if (isTo && cur.mate) ctx.fillStyle = "rgba(224,108,117,0.58)";
        else if (isTo) ctx.fillStyle = "rgba(212,168,83,0.45)";
        else if (isFrom) ctx.fillStyle = "rgba(212,168,83,0.2)";
        else ctx.fillStyle = isLight ? PALETTE.lightSq : PALETTE.darkSq;
        ctx.fill();
        ctx.strokeStyle = "rgba(212,168,83,0.06)";
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
    }

    // Lucena 4th-rank glowing "bridge" overlay
    if (film.overlay === "bridge") {
      const b0 = project(0, 4.5, cx, cy, halfW, depth, tilt);
      const b1 = project(8, 4.5, cx, cy, halfW, depth, tilt);
      ctx.save();
      ctx.strokeStyle = `rgba(243,209,134,${(0.35 + 0.25 * Math.sin(state.t * 2.5)).toFixed(3)})`;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(b0[0], b0[1]); ctx.lineTo(b1[0], b1[1]);
      ctx.stroke();
      ctx.restore();
    }

    // Golden trailing arc for active move
    const moveProgress = easeOutCubic(Math.min(1, frac * 1.45));
    if (cur.from && cur.to) {
      const sPt = project(cur.from[0] + 0.5, cur.from[1] + 0.5, cx, cy, halfW, depth, tilt);
      const ePt = project(cur.to[0] + 0.5, cur.to[1] + 0.5, cx, cy, halfW, depth, tilt);
      const midX = (sPt[0] + ePt[0]) * 0.5;
      const midY = (sPt[1] + ePt[1]) * 0.5 - 24;
      ctx.save();
      ctx.strokeStyle = cur.mate ? "rgba(224,108,117,0.8)" : "rgba(243,209,134,0.72)";
      ctx.lineWidth = cur.mate ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(sPt[0], sPt[1]);
      ctx.quadraticCurveTo(midX, midY, ePt[0], ePt[1]);
      ctx.stroke();
      ctx.restore();

      const key = `${film.id}-${idx}`;
      if (key !== state.lastFrameKey) {
        state.lastFrameKey = key;
        if (cur.mate) spawnSparks(ePt[0], ePt[1], "rgba(243,209,134,ALPHA)", 32);
        else if (cur.cap) spawnSparks(ePt[0], ePt[1], "rgba(224,108,117,ALPHA)", 16);
        else if (cur.check) spawnSparks(ePt[0], ePt[1], "rgba(212,168,83,ALPHA)", 12);
      }
    }

    // Draw pieces (with smooth glide for the moving piece)
    const boardToDraw = cur.board;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const ch = boardToDraw[`${c},${r}`];
        if (!ch) continue;
        let dc = c + 0.5, dr = r + 0.5, lift = 0;
        if (cur.from && cur.to && cur.to[0] === c && cur.to[1] === r && moveProgress < 1) {
          dc = cur.from[0] + 0.5 + (cur.to[0] - cur.from[0]) * moveProgress;
          dr = cur.from[1] + 0.5 + (cur.to[1] - cur.from[1]) * moveProgress;
          lift = Math.sin(moveProgress * Math.PI) * 16;
        }
        const [px, py, sc] = project(dc, dr, cx, cy, halfW, depth, tilt);
        const isWhite = ch === ch.toUpperCase();
        const fontSize = Math.max(12, Math.round((halfW / 4.2) * sc));
        ctx.font = `${fontSize}px "Segoe UI Symbol", "Apple Symbols", Georgia, serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        // Soft ground shadow
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillText(PIECE_GLYPH[ch], px + 1.5, py + 2.5);
        ctx.fillStyle = isWhite ? PALETTE.ivory : "#b7996e";
        ctx.fillText(PIECE_GLYPH[ch], px, py - lift);
      }
    }

    // Left-side cinematic title & live SAN caption
    const padX = Math.max(22, w * 0.045);
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(212,168,83,0.85)";
    ctx.font = `700 11px system-ui, -apple-system, sans-serif`;
    ctx.fillText("GRANDMASTER SALON • LIVE REEL", padX, h * 0.25);

    ctx.fillStyle = PALETTE.ivory;
    ctx.font = `700 ${Math.round(Math.min(26, w * 0.028))}px Georgia, "Times New Roman", serif`;
    ctx.fillText(film.title, padX, h * 0.39);

    ctx.fillStyle = "rgba(239,228,207,0.68)";
    ctx.font = `400 13px system-ui, -apple-system, sans-serif`;
    ctx.fillText(film.subtitle, padX, h * 0.49);

    // Floating SAN badge
    const moveNo = idx === 0 ? "Start" : `${Math.ceil(idx / 2)}.${idx % 2 === 0 ? ".." : ""} ${cur.san}`;
    ctx.fillStyle = cur.mate ? PALETTE.goldBright : "rgba(212,168,83,0.92)";
    ctx.font = `700 22px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(moveNo, padX, h * 0.67);

    // Progress bar at bottom
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(0, h - 3, w, 3);
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(0, h - 3, w * cycleT, 3);
  }

  function drawGeometryFilm(ctx, w, h, dt, film) {
    const cx = w * 0.62;
    const cy = h * 0.56;
    const halfW = Math.min(w * 0.24, h * 0.62);
    const depth = halfW * 0.56;
    const tilt = 0.24;

    // Perspective lattice
    for (let i = 0; i <= 8; i++) {
      const a = project(i, 0, cx, cy, halfW, depth, tilt);
      const b = project(i, 8, cx, cy, halfW, depth, tilt);
      const c = project(0, i, cx, cy, halfW, depth, tilt);
      const d = project(8, i, cx, cy, halfW, depth, tilt);
      ctx.strokeStyle = "rgba(212,168,83,0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.stroke();
    }

    // Animated knight tour constellation
    const total = KNIGHT_TOUR.length;
    const headFloat = ((state.t % film.durationSec) / film.durationSec) * total;
    const head = Math.floor(headFloat);
    const trailLen = 11;

    for (let k = 0; k < trailLen; k++) {
      const i0 = (head - k + total) % total;
      const i1 = (head - k - 1 + total) % total;
      const p0 = project(KNIGHT_TOUR[i0][0] + 0.5, KNIGHT_TOUR[i0][1] + 0.5, cx, cy, halfW, depth, tilt);
      const p1 = project(KNIGHT_TOUR[i1][0] + 0.5, KNIGHT_TOUR[i1][1] + 0.5, cx, cy, halfW, depth, tilt);
      const alpha = (1 - k / trailLen) * 0.85;
      ctx.strokeStyle = `rgba(243,209,134,${alpha.toFixed(3)})`;
      ctx.lineWidth = 2.6 - k * 0.16;
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.quadraticCurveTo((p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5 - 14, p1[0], p1[1]);
      ctx.stroke();

      ctx.fillStyle = `rgba(243,209,134,${(alpha * 0.9).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p0[0], p0[1], 3.2 - k * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }

    // Knight head glyph
    const hp = project(KNIGHT_TOUR[head][0] + 0.5, KNIGHT_TOUR[head][1] + 0.5, cx, cy, halfW, depth, tilt);
    const pulse = 10 + 18 * (0.5 + 0.5 * Math.sin(state.t * 4));
    ctx.strokeStyle = "rgba(243,209,134,0.45)";
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(hp[0], hp[1], pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.font = `28px "Segoe UI Symbol", "Apple Symbols", Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = PALETTE.ivory;
    ctx.fillText("♘", hp[0], hp[1] - 4);

    // Titles
    const padX = Math.max(22, w * 0.045);
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(212,168,83,0.85)";
    ctx.font = `700 11px system-ui, -apple-system, sans-serif`;
    ctx.fillText("GRANDMASTER SALON • LIVE REEL", padX, h * 0.25);
    ctx.fillStyle = PALETTE.ivory;
    ctx.font = `700 ${Math.round(Math.min(26, w * 0.028))}px Georgia, "Times New Roman", serif`;
    ctx.fillText(film.title, padX, h * 0.39);
    ctx.fillStyle = "rgba(239,228,207,0.68)";
    ctx.font = `400 13px system-ui, -apple-system, sans-serif`;
    ctx.fillText(film.subtitle, padX, h * 0.49);
    ctx.fillStyle = "rgba(212,168,83,0.75)";
    ctx.font = `600 13px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(`Step ${head + 1} / ${total}  •  L-vector tour`, padX, h * 0.67);

    const cycleT = (state.t % film.durationSec) / film.durationSec;
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(0, h - 3, w, 3);
    ctx.fillStyle = PALETTE.gold;
    ctx.fillRect(0, h - 3, w * cycleT, 3);
  }

  function resizeCanvas() {
    if (!state.canvas) return;
    const rect = state.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || 900));
    const h = state.expanded ? 420 : 250;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.width = w;
    state.height = h;
    state.canvas.width = w * dpr;
    state.canvas.height = h * dpr;
    state.canvas.style.height = h + "px";
    state.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function tick(ts) {
    if (!state.canvas || !document.body.contains(state.canvas) || state.collapsed) {
      state.rafId = null;
      return;
    }
    const dt = state.lastTs ? Math.min(0.05, (ts - state.lastTs) / 1000) : 0.016;
    state.lastTs = ts;
    if (state.playing) state.t += dt;

    const ctx = state.ctx;
    const w = state.width, h = state.height;
    const film = FILMS[state.filmIdx];
    drawBackdrop(ctx, w, h, state.t);
    if (film.id === "geometry") drawGeometryFilm(ctx, w, h, dt, film);
    else drawBoardFilm(ctx, w, h, dt, film);
    drawMotesAndSparks(ctx, w, h, dt, state.t);

    state.rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (state.rafId || state.collapsed || !state.canvas) return;
    state.lastTs = 0;
    state.rafId = requestAnimationFrame(tick);
  }

  function isOverviewActive() {
    const btn = document.querySelector('#main-nav .nav-item[data-page="overview"]');
    return !!(btn && btn.classList.contains("active"));
  }

  function mountCinemaIfOverview() {
    const root = document.getElementById("page-root");
    if (!root || !isOverviewActive()) {
      if (state.rafId) { cancelAnimationFrame(state.rafId); state.rafId = null; }
      return;
    }
    if (document.getElementById("salon-cinema-card")) return;

    const wrap = document.createElement("div");
    wrap.id = "salon-cinema-card";
    wrap.className = "salon-cinema-card";
    wrap.style.cssText = "margin-bottom:18px;border-radius:14px;overflow:hidden;border:1px solid rgba(212,168,83,0.28);background:#0f0c09;box-shadow:0 12px 32px rgba(0,0,0,0.4);";
    wrap.innerHTML = state.collapsed
      ? `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 14px;font-size:12.5px;color:var(--text-muted)">
           <span>🎞️ Grandmaster Salon Cinema (3 visual chess reels)</span>
           <button class="btn tiny" id="sc-toggle-collapse">Show Reel</button>
         </div>`
      : `<div style="position:relative;width:100%;overflow:hidden">
           <canvas id="sc-canvas" style="display:block;width:100%;height:${state.expanded ? 420 : 250}px"></canvas>
           <div style="position:absolute;top:10px;right:12px;display:flex;gap:6px;flex-wrap:wrap;z-index:2">
             ${FILMS.map((f, i) => `<button class="btn tiny ${i === state.filmIdx ? "amber" : ""}" data-sc-film="${i}" style="backdrop-filter:blur(6px)">${i + 1}</button>`).join("")}
             <button class="btn tiny" id="sc-play" title="Play / Pause">${state.playing ? "⏸" : "▶"}</button>
             <button class="btn tiny" id="sc-expand" title="Expand / Shrink">${state.expanded ? "⤡" : "⤢"}</button>
             <button class="btn tiny" id="sc-toggle-collapse" title="Hide reel">✕</button>
           </div>
         </div>`;

    const firstChild = root.firstChild;
    root.insertBefore(wrap, firstChild);

    const colBtn = document.getElementById("sc-toggle-collapse");
    if (colBtn) colBtn.addEventListener("click", () => {
      state.collapsed = !state.collapsed;
      try { (window.safeStore || localStorage).setItem("cc_cinema_collapsed", state.collapsed ? "1" : "0"); } catch (e) { /* ignore */ }
      wrap.remove();
      mountCinemaIfOverview();
    });

    if (state.collapsed) return;

    state.canvas = document.getElementById("sc-canvas");
    state.ctx = state.canvas.getContext("2d");
    resizeCanvas();
    startLoop();

    wrap.querySelectorAll("[data-sc-film]").forEach((b) => {
      b.addEventListener("click", () => {
        state.filmIdx = parseInt(b.dataset.scFilm, 10);
        state.t = 0;
        state.lastFrameKey = null;
        state.sparks = [];
        wrap.querySelectorAll("[data-sc-film]").forEach((x, idx) => x.classList.toggle("amber", idx === state.filmIdx));
      });
    });
    const playBtn = document.getElementById("sc-play");
    if (playBtn) playBtn.addEventListener("click", () => {
      state.playing = !state.playing;
      playBtn.textContent = state.playing ? "⏸" : "▶";
    });
    const expBtn = document.getElementById("sc-expand");
    if (expBtn) expBtn.addEventListener("click", () => {
      state.expanded = !state.expanded;
      expBtn.textContent = state.expanded ? "⤡" : "⤢";
      resizeCanvas();
    });
  }

  window.addEventListener("resize", () => {
    if (state.canvas && document.body.contains(state.canvas)) resizeCanvas();
  });

  function boot() {
    const root = document.getElementById("page-root");
    if (!root) return;
    mountCinemaIfOverview();
    const obs = new MutationObserver(() => {
      if (isOverviewActive() && !document.getElementById("salon-cinema-card")) {
        mountCinemaIfOverview();
      } else if (!isOverviewActive() && state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
    });
    obs.observe(root, { childList: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
