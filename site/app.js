(function () {
  const { full, stockfish } = window.CHESS_DATA;
  const root = document.getElementById("page-root");

  // Populate sidebar badges
  document.getElementById("sidebar-username").textContent = full.profile.username || "saumitraphatak";
  document.getElementById("badge-rapid").textContent = full.formats.rapid.current_rating;
  document.getElementById("badge-blitz").textContent = full.formats.blitz.current_rating;
  document.getElementById("badge-bullet").textContent = full.formats.bullet.current_rating;
  document.getElementById("badge-puzzles").textContent = stockfish.puzzles.length;
  document.getElementById("sidebar-meta").textContent =
    `${full.total_standard_3formats.toLocaleString()} games • ${stockfish.total_games_analyzed} SF19 deep`;

  // State
  let currentPage = "overview";
  const openingsState = { fmt: "overall", color: "white", mode: "most_played", search: "", sortKey: null, sortDir: -1 };
  // ---- Puzzle progress (persistent) + spaced repetition (Leitner) ----
  // progress[id] = { solved, attempts, wrong, firstTry, box, lastSeen, due }
  const SRS_INTERVALS = [0, 1, 3, 7, 21]; // days per Leitner box (box 1..5 -> index 0..4)
  const DAY = 86400000;

  function loadProgress() {
    try {
      const raw = JSON.parse(localStorage.getItem("cc_puzzle_progress") || "null");
      if (raw && typeof raw === "object") return raw;
    } catch (e) { /* ignore */ }
    // migrate old solved-only list if present
    const map = {};
    try {
      const old = JSON.parse(localStorage.getItem("cc_solved_puzzles") || "[]");
      old.forEach((id) => { map[id] = { solved: true, attempts: 1, wrong: 0, firstTry: true, box: 2, lastSeen: Date.now(), due: Date.now() + SRS_INTERVALS[1] * DAY }; });
    } catch (e) { /* ignore */ }
    return map;
  }

  const trainerState = {
    fmt: "all",
    motif: "all",
    phase: "all",
    status: "all",        // all | unsolved | failed | due
    currentIdx: 0,
    selectedSq: null,
    hintSq: null,
    revealed: false,       // in review mode (solution shown)
    feedback: null,
    pvIndex: 0,            // position in the PV line during review
    pendingPromo: null,    // {from, to} awaiting promotion choice
    progress: loadProgress(),
  };

  // Per-session stats (reset on reload)
  const session = { attempts: 0, solved: 0, firstTry: 0, streak: 0, bestStreak: 0 };

  function saveProgress() {
    localStorage.setItem("cc_puzzle_progress", JSON.stringify(trainerState.progress));
  }

  function progFor(id) {
    return trainerState.progress[id] || { solved: false, attempts: 0, wrong: 0, firstTry: false, box: 1, lastSeen: 0, due: 0 };
  }

  function recordAttempt(pz, correct) {
    const p = progFor(pz.id);
    const firstAttempt = p.attempts === 0;
    p.attempts += 1;
    session.attempts += 1;
    if (correct) {
      if (!p.solved && firstAttempt) { p.firstTry = true; session.firstTry += 1; }
      p.solved = true;
      p.box = Math.min((p.box || 1) + 1, 5);
      session.solved += 1;
      session.streak += 1;
      session.bestStreak = Math.max(session.bestStreak, session.streak);
    } else {
      p.wrong += 1;
      p.box = 1;
      session.streak = 0;
    }
    p.lastSeen = Date.now();
    p.due = Date.now() + SRS_INTERVALS[(p.box || 1) - 1] * DAY;
    trainerState.progress[pz.id] = p;
    saveProgress();
  }

  const solvedCount = () => Object.values(trainerState.progress).filter((p) => p.solved).length;

  // ---- Live engine (optional; only when the app is served over HTTP via start_server.sh) ----
  const engine = { status: "unknown", name: null, depth: 16, eval: null }; // eval = {fen, loading, data, error}
  const engineAvailable = () => typeof location !== "undefined" && /^https?:$/.test(location.protocol);

  function probeEngine() {
    if (engine.status !== "unknown" || !engineAvailable()) return;
    engine.status = "probing";
    fetch("/engine/health").then((r) => r.json()).then((d) => {
      engine.status = d && d.ok ? "ok" : "off";
      if (d && d.name) engine.name = d.name;
      if (d && d.default_depth) engine.depth = d.default_depth;
      if (currentPage === "trainer") renderTrainerPage();
    }).catch(() => { engine.status = "off"; });
  }

  function analyzePosition(fen) {
    engine.eval = { fen, loading: true, data: null, error: null };
    renderTrainerPage();
    fetch(`/engine/analyze?fen=${encodeURIComponent(fen)}&depth=${engine.depth}`)
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.ok) engine.eval = { fen, loading: false, data: null, error: (d && d.reason) || "analysis failed" };
        else engine.eval = { fen, loading: false, data: d, error: null };
        if (currentPage === "trainer") renderTrainerPage();
      })
      .catch((e) => { engine.eval = { fen, loading: false, data: null, error: String(e) }; if (currentPage === "trainer") renderTrainerPage(); });
  }

  function fmtEngineScore(score) {
    if (!score) return "—";
    if (score.type === "mate") return (score.value > 0 ? "#" : "#-") + Math.abs(score.value);
    const v = (score.value / 100).toFixed(2);
    return score.value >= 0 ? "+" + v : v;
  }

  // Convert a UCI pv (from the shown FEN) into readable SAN.
  function pvToSan(fen, pvUci) {
    try {
      const g = new MiniChess(fen);
      const out = [];
      for (const u of pvUci.slice(0, 8)) { const m = g.move(u); if (!m) break; out.push(m.san); }
      return out.join(" ");
    } catch (e) { return pvUci.slice(0, 8).join(" "); }
  }

  function scoreClass(rate) {
    if (rate >= 55) return "good";
    if (rate >= 48) return "info";
    if (rate >= 42) return "warn";
    return "bad";
  }

  function barColor(rate) {
    if (rate >= 55) return "";
    if (rate >= 49) return "sky";
    if (rate >= 44) return "amber";
    return "rose";
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtEval(cp, mate) {
    if (mate !== null && mate !== undefined) return (mate > 0 ? "+M" : "-M") + Math.abs(mate);
    const v = (cp / 100).toFixed(2);
    return cp >= 0 ? `+${v}` : v;
  }

  // Navigation
  document.querySelectorAll("#main-nav .nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      navigate(btn.dataset.page);
      closeNav();
    });
  });

  // Mobile nav drawer
  const appShell = document.querySelector(".app-shell");
  const navScrim = document.getElementById("nav-scrim");
  const navToggle = document.getElementById("nav-toggle");
  function openNav() { if (appShell) appShell.classList.add("nav-open"); if (navScrim) navScrim.classList.add("show"); if (navToggle) navToggle.setAttribute("aria-expanded", "true"); }
  function closeNav() { if (appShell) appShell.classList.remove("nav-open"); if (navScrim) navScrim.classList.remove("show"); if (navToggle) navToggle.setAttribute("aria-expanded", "false"); }
  if (navToggle) navToggle.addEventListener("click", () => {
    (appShell && appShell.classList.contains("nav-open")) ? closeNav() : openNav();
  });
  if (navScrim) navScrim.addEventListener("click", closeNav);

  // Re-render on connectivity change so external links reflect online/offline state
  if (window.addEventListener) {
    window.addEventListener("online", render);
    window.addEventListener("offline", render);
  }

  function navigate(page) {
    currentPage = page;
    document.querySelectorAll("#main-nav .nav-item").forEach((b) => {
      b.classList.toggle("active", b.dataset.page === page);
    });
    window.scrollTo({ top: 0, behavior: "instant" });
    render();
  }

  function render() {
    if (currentPage === "overview") renderOverview();
    else if (["rapid", "blitz", "bullet"].includes(currentPage)) renderFormatPage(currentPage);
    else if (currentPage === "openings") renderOpeningsPage();
    else if (currentPage === "trainer") renderTrainerPage();
  }

  /* ==================== 1. OVERVIEW PAGE ==================== */
  function renderOverview() {
    const ov = full.formats.overall;
    const rp = full.formats.rapid;
    const bl = full.formats.blitz;
    const bu = full.formats.bullet;
    const sfOv = stockfish.formats.overall;
    const sfR = stockfish.formats.rapid;
    const sfB = stockfish.formats.blitz;

    const topMotifs = Object.entries(sfOv.motifs).slice(0, 6);
    const maxMotif = Math.max(...topMotifs.map((m) => m[1]), 1);

    // --- live data helpers (keep prose in sync with data.js on every refresh) ---
    const LONG = "Long / Endgame (36+ moves)";
    const opFind = (fmt, color, sub) => {
      const o = full.formats[fmt].openings[color];
      const all = [...(o.best || []), ...(o.worst || []), ...(o.most_played || [])];
      return all.find((x) => x.name.toLowerCase().includes(sub.toLowerCase())) || null;
    };
    const umFind = (fmt, key, move) => (full.formats[fmt].usual_moves[key] || []).find((m) => m.move === move) || null;
    const tilt = (fmt, sub) => { const t = full.formats[fmt].tilt.find((x) => x.state.toLowerCase().includes(sub.toLowerCase())); return t ? t.score_rate : null; };
    const leak = (label, obj) => obj ? `<strong>${label}</strong> (${obj.score_rate}% in ${obj.games} games)` : `<strong>${label}</strong>`;

    const c4ov = umFind("overall", "white_first", "c4");
    const c4rp = umFind("rapid", "white_first", "c4");
    const d4ov = umFind("overall", "white_first", "d4");
    const benoniRp = umFind("rapid", "black_vs_d4", "c5");
    const benoniOv = umFind("overall", "black_vs_d4", "c5");
    const kingsEnglish = opFind("rapid", "white", "kings english");
    const fourKnights = opFind("rapid", "white", "four knights quiet");
    const longRp = rp.length_buckets[LONG], longBl = bl.length_buckets[LONG], longOv = ov.length_buckets[LONG];
    const tiltFresh = tilt("rapid", "fresh"), tilt2w = tilt("rapid", "2+ wins"), tilt2l = tilt("rapid", "after 2 losses"), tilt3l = tilt("rapid", "3+ losses");
    const tiltDrop = (tiltFresh != null && tilt3l != null) ? (tiltFresh - tilt3l).toFixed(1) : "—";

    // weakness #4 live leaks
    const agincourt = opFind("overall", "white", "agincourt");
    const d4d5rp = umFind("rapid", "black_vs_d4", "d5");
    const smithMorra = opFind("blitz", "black", "smith morra gambit accepted");

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Coach's Executive Report</h1>
          <p class="page-subtitle">
            Full analysis of <strong>${ov.games.toLocaleString()}</strong> standard Chess.com games across Rapid, Blitz &amp; Bullet + Stockfish 19 deep tactical audit on ${stockfish.total_games_analyzed} recent games.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="btn-print">🖨️ Print / Save as PDF</button>
          <a class="pill-link ${navigator.onLine ? "" : "disabled"}" href="${esc(full.profile.url)}" target="_blank" rel="noopener"
             title="${navigator.onLine ? "Open your Chess.com profile" : "You're offline — reconnect to open Chess.com"}">
            View @${esc(full.profile.username)} on Chess.com ↗
          </a>
        </div>
      </div>

      <div class="grid-3">
        ${["rapid", "blitz", "bullet"].map((fmt) => {
          const f = full.formats[fmt];
          const s = stockfish.formats[fmt];
          const icon = fmt === "rapid" ? "⏱️" : fmt === "blitz" ? "⚡" : "🚀";
          const label = fmt[0].toUpperCase() + fmt.slice(1);
          return `
            <div class="fmt-card" data-jump="${fmt}">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
                <span style="font-weight:700;font-size:16px">${icon} ${label}</span>
                <span class="tag info">${f.games.toLocaleString()} games</span>
              </div>
              <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:10px">
                <span style="font-size:32px;font-weight:800;letter-spacing:-0.02em">${f.current_rating}</span>
                <span style="font-size:13px;color:var(--amber);font-weight:600">Peak ${f.peak_rating}</span>
              </div>
              <div class="wdl-bar" style="margin-bottom:8px">
                <div class="wdl-w" style="width:${f.win_rate}%"></div>
                <div class="wdl-d" style="width:${f.draw_rate}%"></div>
                <div class="wdl-l" style="width:${f.loss_rate}%"></div>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted)">
                <span>W ${f.win_rate}% • D ${f.draw_rate}% • L ${f.loss_rate}%</span>
                <span>ACPL ${s.acpl}</span>
              </div>
            </div>
          `;
        }).join("")}
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">💪 Your Core Strengths</h2>
            <span class="tag good">Keep Leveraging</span>
          </div>
          <div class="insight-list">
            <div class="insight-item">
              <div class="insight-title">
                <span>1. Rock-Solid Opening Phase</span>
                <span class="tag good">ACPL ${sfOv.phase_acpl.opening}</span>
              </div>
              <div class="insight-body">
                Stockfish 19 measures only <strong>${sfOv.phase_acpl.opening} ACPL</strong> and a <strong>${sfOv.phase_blunder_rate.opening}%</strong> blunder rate in your first 10 moves (${sfR.phase_acpl.opening} in Rapid, ${sfB.phase_acpl.opening} in Blitz). You consistently exit the opening with playable or better positions.
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>2. Dominant Long-Game &amp; Endgame Grinder</span>
                <span class="tag good">${longRp.score_rate}% Rapid Score</span>
              </div>
              <div class="insight-body">
                When games reach 36+ moves, your score jumps to <strong>${longRp.score_rate}% in Rapid</strong>, <strong>${longBl.score_rate}% in Blitz</strong>, and <strong>${longOv.score_rate}% overall</strong>—far higher than your sub-35 move games (${ov.length_buckets["Medium (20-35 moves)"].score_rate}%).
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>3. Lethal 1. c4 English Opening as White</span>
                <span class="tag good">${c4rp ? c4rp.score_rate : "—"}% in Rapid</span>
              </div>
              <div class="insight-body">
                While <strong>1. d4</strong> is your workhorse (${d4ov ? d4ov.games.toLocaleString() : "—"} games, ${d4ov ? d4ov.score_rate : "—"}%), your <strong>1. c4 English</strong> scores <strong>${c4ov ? c4ov.score_rate : "—"}% overall</strong> across ${c4ov ? c4ov.games : "—"} games—and a strong <strong>${c4rp ? c4rp.score_rate : "—"}% in Rapid</strong>${(kingsEnglish && fourKnights) ? ` (${kingsEnglish.score_rate}% vs King's English, ${fourKnights.score_rate}% in the Four Knights Quiet Line)` : ""}.
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>4. Strong Queenside Castling &amp; 1...c5 vs d4</span>
                <span class="tag good">${ov.castling.queenside.score_rate}% O-O-O</span>
              </div>
              <div class="insight-body">
                You score <strong>${ov.castling.queenside.score_rate}%</strong> when castling queenside (vs ${ov.castling.kingside.score_rate}% kingside). As Black against 1. d4, <strong>1...c5</strong> scores <strong>${benoniRp ? benoniRp.score_rate : "—"}% in Rapid</strong> and ${benoniOv ? benoniOv.score_rate : "—"}% overall.
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">🚨 Your Biggest Rating Leaks</h2>
            <span class="tag bad">Fix First for +100 Elo</span>
          </div>
          <div class="insight-list">
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>1. Middlegame Blunder Spike (Moves 11–25)</span>
                <span class="tag bad">ACPL ${sfOv.phase_acpl.middlegame}</span>
              </div>
              <div class="insight-body">
                Your ACPL jumps from Opening (${sfOv.phase_acpl.opening}) to Middlegame (<strong>${sfOv.phase_acpl.middlegame}</strong>), with a <strong>${sfOv.phase_blunder_rate.middlegame}%</strong> blunder rate per move. Top Stockfish culprits: <strong>Hung Pieces (${sfOv.motifs["Hung Piece / En Prise"] || 0})</strong>, <strong>King Safety Checks (${sfOv.motifs["King Safety / Check Tactic"] || 0})</strong>, and <strong>Allowed Forks (${sfOv.motifs["Allowed Fork / Tactical Shot"] || 0})</strong>.
              </div>
            </div>
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>2. Severe Tilt Drop After 2+ Losses</span>
                <span class="tag bad">-${tiltDrop}% in Rapid</span>
              </div>
              <div class="insight-body">
                In Rapid, you score <strong>${tiltFresh}%</strong> in a fresh session and <strong>${tilt2w}%</strong> after 2+ wins, but crash to <strong>${tilt2l}% after 2 losses</strong> and <strong>${tilt3l}% after 3+ losses</strong>. Stopping after 2 consecutive losses is the single easiest Elo gain in your profile.
              </div>
            </div>
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>3. Leaving Your King Uncastled (${ov.castling.none.pct}% of Games)</span>
                <span class="tag bad">${ov.castling.none.score_rate}% Score</span>
              </div>
              <div class="insight-body">
                Across ${ov.castling.none.games.toLocaleString()} games where you didn't castle, your score drops to <strong>${ov.castling.none.score_rate}%</strong> (and <strong>${bl.castling.none.score_rate}% in Blitz</strong>). Prioritizing king safety before launching middlegame attacks directly cuts down your King Safety &amp; Allowed Checkmate blunders.
              </div>
            </div>
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>4. Specific Opening Leaks &amp; Bullet Timeouts</span>
                <span class="tag warn">Actionable Fixes</span>
              </div>
              <div class="insight-body">
                Patch these high-frequency leaks: ${leak("1. c4 vs the Agincourt Defense", agincourt)}, ${leak("1. d4 d5 as Black in Rapid", d4d5rp)}, ${leak("Smith-Morra Gambit Accepted in Blitz", smithMorra)}, and <strong>Bullet flagging</strong> (${bu.time_trouble.timeout_loss_pct}% of Bullet losses are on time).
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">3-Format Comparison Matrix</h2>
            <span class="card-note">All ${ov.games.toLocaleString()} standard games</span>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Metric</th>
                  <th>⏱️ Rapid</th>
                  <th>⚡ Blitz</th>
                  <th>🚀 Bullet</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Total Games</td><td>${rp.games.toLocaleString()}</td><td>${bl.games.toLocaleString()}</td><td>${bu.games.toLocaleString()}</td></tr>
                <tr><td>Current / Peak Rating</td><td><strong>${rp.current_rating}</strong> / ${rp.peak_rating}</td><td><strong>${bl.current_rating}</strong> / ${bl.peak_rating}</td><td><strong>${bu.current_rating}</strong> / ${bu.peak_rating}</td></tr>
                <tr><td>Score Rate (W + ½D)</td><td><span class="tag ${scoreClass(rp.score_rate)}">${rp.score_rate}%</span></td><td><span class="tag ${scoreClass(bl.score_rate)}">${bl.score_rate}%</span></td><td><span class="tag ${scoreClass(bu.score_rate)}">${bu.score_rate}%</span></td></tr>
                <tr><td>White / Black Score</td><td>${rp.color_stats.white.score_rate}% / ${rp.color_stats.black.score_rate}%</td><td>${bl.color_stats.white.score_rate}% / ${bl.color_stats.black.score_rate}%</td><td>${bu.color_stats.white.score_rate}% / ${bu.color_stats.black.score_rate}%</td></tr>
                <tr><td>Chess.com Avg Accuracy</td><td>${rp.accuracy.avg ?? "—"}%</td><td>${bl.accuracy.avg ?? "—"}%</td><td>${bu.accuracy.avg ?? "—"}%</td></tr>
                <tr><td>Stockfish 19 ACPL</td><td>${stockfish.formats.rapid.acpl}</td><td>${stockfish.formats.blitz.acpl}</td><td>${stockfish.formats.bullet.acpl}</td></tr>
                <tr><td>Blunders / Game (SF19)</td><td>${stockfish.formats.rapid.blunders_per_game}</td><td>${stockfish.formats.blitz.blunders_per_game}</td><td>${stockfish.formats.bullet.blunders_per_game}</td></tr>
                <tr><td>Timeout % of Losses</td><td>${rp.time_trouble.timeout_loss_pct}%</td><td>${bl.time_trouble.timeout_loss_pct}%</td><td><span class="tag bad">${bu.time_trouble.timeout_loss_pct}%</span></td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Stockfish 19 Mistake Motifs</h2>
            <button class="btn primary" id="btn-go-trainer">Practice ${stockfish.puzzles.length} Puzzles →</button>
          </div>
          <div class="bar-list">
            ${topMotifs.map(([name, cnt], idx) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${esc(name)}</span>
                  <span class="bar-val">${cnt} instances</span>
                </div>
                <div class="bar-track">
                  <div class="bar-fill ${idx === 0 ? "rose" : idx < 3 ? "amber" : "sky"}" style="width:${(100 * cnt / maxMotif).toFixed(1)}%"></div>
                </div>
              </div>
            `).join("")}
          </div>
          <p class="card-note" style="margin-top:14px">
            Based on ${sfOv.moves_analyzed.toLocaleString()} player moves evaluated at Depth ${stockfish.depth} across ${sfOv.games_analyzed} recent games (${stockfish.formats.rapid.games_analyzed} Rapid, ${stockfish.formats.blitz.games_analyzed} Blitz, ${stockfish.formats.bullet.games_analyzed} Bullet).
          </p>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">🗓️ Personalized 4-Week Road to 2050+ Rapid / 2000 Blitz</h2>
          <span class="tag info">Built from your data</span>
        </div>
        <div class="grid-2">
          <div class="insight-item action">
            <div class="insight-title"><span>Week 1: The "Blunder-Check" Middlegame Habit</span><span class="tag warn">Moves 11–25</span></div>
            <div class="insight-body">Before every middlegame move, run a 3-second checklist: <em>Checks, Captures, Undefended Pieces</em>. Do 15 puzzles/day in the <strong>Tactics &amp; Blunder Lab</strong> filtered to <em>Hung Piece</em> and <em>Allowed Fork</em>.</div>
          </div>
          <div class="insight-item action">
            <div class="insight-title"><span>Week 2: Enforce the 2-Loss Tilt Stop Rule</span><span class="tag warn">+60–80 Elo</span></div>
            <div class="insight-body">Your data proves your win rate collapses after 2 straight losses (${tiltFresh}% → ${tilt3l}% in Rapid). Hard rule: after 2 consecutive losses, stop rated games and review the 2 losses or do 5 puzzles instead.</div>
          </div>
          <div class="insight-item action">
            <div class="insight-title"><span>Week 3: Patch Your 3 Biggest Opening Leaks</span><span class="tag warn">Repertoire</span></div>
            <div class="insight-body">1) Learn a clean setup vs <strong>the Agincourt (1. c4 e6)</strong>; 2) Against <strong>the Smith-Morra (1. e4 c5 2. d4 cxd4 3. c3)</strong>, switch to the solid <strong>3...Nf6</strong> declined line instead of accepting; 3) Lean into <strong>1...c5 / 1...Nf6</strong> vs 1. d4 in Rapid or tighten your 1...d5 QGD lines.</div>
          </div>
          <div class="insight-item action">
            <div class="insight-title"><span>Week 4: Endgame Conversion Precision</span><span class="tag warn">ACPL ${sfR.phase_acpl.endgame} → 50</span></div>
            <div class="insight-body">You already outlast opponents into 36+ move endgames (${longRp.score_rate}% Rapid score!), yet Stockfish flags <strong>${sfOv.motifs["Endgame Conversion Error"] || 0} endgame conversion errors</strong> (${sfR.phase_acpl.endgame} ACPL in Rapid endgames). Drill rook-endgame activity and passed-pawn calculation to convert even more winning positions cleanly.</div>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll("[data-jump]").forEach((el) => {
      el.addEventListener("click", () => navigate(el.dataset.jump));
    });
    document.getElementById("btn-go-trainer").addEventListener("click", () => navigate("trainer"));
    const printBtn = document.getElementById("btn-print");
    if (printBtn) printBtn.addEventListener("click", () => window.print());
    const chesscomLink = document.getElementById("page-root").querySelector(".pill-link");
    if (chesscomLink && !navigator.onLine) chesscomLink.addEventListener("click", (e) => e.preventDefault());
  }

  /* ==================== 2. FORMAT ANALYSIS PAGES (RAPID / BLITZ / BULLET) ==================== */
  function renderFormatPage(fmt) {
    const f = full.formats[fmt];
    const sf = stockfish.formats[fmt];
    const label = fmt[0].toUpperCase() + fmt.slice(1);
    const icon = fmt === "rapid" ? "⏱️" : fmt === "blitz" ? "⚡" : "🚀";
    const chartColor = fmt === "rapid" ? "#10b981" : fmt === "blitz" ? "#f59e0b" : "#38bdf8";

    const motifs = Object.entries(sf.motifs).slice(0, 8);
    const maxMotif = Math.max(...motifs.map((m) => m[1]), 1);

    const lossTotal = Math.max(f.losses, 1);
    const winTotal = Math.max(f.wins, 1);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icon} ${label} Deep-Dive Analysis</h1>
          <p class="page-subtitle">
            All <strong>${f.games.toLocaleString()}</strong> ${label} games (2020–2026) + Stockfish 19 audit of your ${sf.games_analyzed} most recent ${label} games.
          </p>
        </div>
        <button class="btn primary" id="btn-fmt-puzzles">Practice ${label} Mistakes (${stockfish.puzzles.filter(p => p.tc === fmt).length}) →</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Current Rating</div>
          <div class="kpi-value" style="color:${chartColor}">${f.current_rating}</div>
          <div class="kpi-sub">Peak: <strong>${f.peak_rating}</strong> • Started: ${f.first_rating}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Overall Record</div>
          <div class="kpi-value">${f.score_rate}%</div>
          <div class="kpi-sub">${f.wins.toLocaleString()}W – ${f.draws}D – ${f.losses.toLocaleString()}L</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Recent 100 Games</div>
          <div class="kpi-value">${f.recent_100.win_rate}%</div>
          <div class="kpi-sub">${f.recent_100.wins}W – ${f.recent_100.draws}D – ${f.recent_100.losses}L</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Stockfish 19 ACPL</div>
          <div class="kpi-value">${sf.acpl}</div>
          <div class="kpi-sub">${sf.blunders_per_game} blunders • ${sf.mistakes_per_game} mistakes / game</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Chess.com Accuracy</div>
          <div class="kpi-value">${f.accuracy.avg ?? "—"}%</div>
          <div class="kpi-sub">Wins: ${f.accuracy.avg_win ?? "—"}% • Losses: ${f.accuracy.avg_loss ?? "—"}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Timeout Losses</div>
          <div class="kpi-value" style="color:${f.time_trouble.timeout_loss_pct > 12 ? "var(--rose)" : "var(--text)"}">${f.time_trouble.timeout_loss_pct}%</div>
          <div class="kpi-sub">Wins on time: ${f.time_trouble.timeout_win_pct}% • Avg ${f.avg_moves.all} moves</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Rating Progression (${label})</h2>
          <span class="card-note">Hover points for monthly details • Gold dot = peak month</span>
        </div>
        <div id="rating-chart-box"></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Phase Accuracy (Stockfish 19)</h2>
            <span class="card-note">Lower ACPL = cleaner play</span>
          </div>
          <div class="bar-list">
            ${["opening", "middlegame", "endgame"].map((ph) => {
              const acpl = sf.phase_acpl[ph] || 0;
              const blr = sf.phase_blunder_rate[ph] || 0;
              const col = acpl <= 45 ? "" : acpl <= 80 ? "amber" : "rose";
              return `
                <div class="bar-row">
                  <div class="bar-top">
                    <span class="bar-label" style="text-transform:capitalize">${ph}</span>
                    <span class="bar-val"><strong>${acpl} ACPL</strong> (${blr}% blunder rate)</span>
                  </div>
                  <div class="bar-track">
                    <div class="bar-fill ${col}" style="width:${Math.min(100, acpl / 1.2).toFixed(1)}%"></div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>

          <div style="margin-top:20px;padding-top:16px;border-top:1px solid var(--border)">
            <div class="card-title" style="font-size:14px;margin-bottom:10px">Move Quality Distribution (${sf.moves_analyzed.toLocaleString()} moves)</div>
            <div class="wdl-bar" style="height:16px;margin-bottom:8px">
              <div style="width:${sf.move_quality.best.pct}%;background:#10b981" title="Best"></div>
              <div style="width:${sf.move_quality.good.pct}%;background:#38bdf8" title="Good"></div>
              <div style="width:${sf.move_quality.inaccuracy.pct}%;background:#f59e0b" title="Inaccuracy"></div>
              <div style="width:${sf.move_quality.mistake.pct}%;background:#fb923c" title="Mistake"></div>
              <div style="width:${sf.move_quality.blunder.pct}%;background:#f43f5e" title="Blunder"></div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--text-muted)">
              <span>🟢 Best ${sf.move_quality.best.pct}%</span>
              <span>🔵 Good ${sf.move_quality.good.pct}%</span>
              <span>🟡 Inacc ${sf.move_quality.inaccuracy.pct}%</span>
              <span>🟠 Mistake ${sf.move_quality.mistake.pct}%</span>
              <span>🔴 Blunder ${sf.move_quality.blunder.pct}%</span>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Top Mistake Motifs in ${label}</h2>
            <span class="card-note">Stockfish 19 detected</span>
          </div>
          <div class="bar-list">
            ${motifs.map(([name, cnt], idx) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${esc(name)}</span>
                  <span class="bar-val">${cnt}</span>
                </div>
                <div class="bar-track">
                  <div class="bar-fill ${idx === 0 ? "rose" : idx < 3 ? "amber" : "sky"}" style="width:${(100 * cnt / maxMotif).toFixed(1)}%"></div>
                </div>
              </div>
            `).join("")}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">White vs. Black &amp; How Games End</h2>
          </div>
          <div class="bar-list" style="margin-bottom:18px">
            ${["white", "black"].map((c) => {
              const cs = f.color_stats[c];
              return `
                <div class="bar-row">
                  <div class="bar-top">
                    <span class="bar-label">${c === "white" ? "⬜ Playing White" : "⬛ Playing Black"} (${cs.games.toLocaleString()} games)</span>
                    <span class="bar-val"><strong>${cs.score_rate}% score</strong> (${cs.win_rate}% wins)</span>
                  </div>
                  <div class="bar-track">
                    <div class="bar-fill ${barColor(cs.score_rate)}" style="width:${cs.score_rate}%"></div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
          <div class="grid-2" style="gap:12px;margin-bottom:0">
            <div>
              <div style="font-size:12px;color:var(--emerald);font-weight:700;margin-bottom:8px;text-transform:uppercase">How You Win</div>
              ${Object.entries(f.win_reasons).slice(0, 4).map(([k, v]) => `
                <div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid rgba(148,163,184,0.08)">
                  <span style="text-transform:capitalize">${esc(k)}</span>
                  <span class="mono">${(100 * v / winTotal).toFixed(1)}%</span>
                </div>
              `).join("")}
            </div>
            <div>
              <div style="font-size:12px;color:var(--rose);font-weight:700;margin-bottom:8px;text-transform:uppercase">How You Lose</div>
              ${Object.entries(f.loss_reasons).slice(0, 4).map(([k, v]) => `
                <div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid rgba(148,163,184,0.08)">
                  <span style="text-transform:capitalize">${esc(k)}</span>
                  <span class="mono">${(100 * v / lossTotal).toFixed(1)}%</span>
                </div>
              `).join("")}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Castling &amp; Game Length Impact</h2>
          </div>
          <div style="font-size:12px;color:var(--text-muted);font-weight:600;margin-bottom:8px;text-transform:uppercase">Castling Habits</div>
          <div class="bar-list" style="margin-bottom:16px">
            ${[
              ["Kingside (O-O)", f.castling.kingside],
              ["Queenside (O-O-O)", f.castling.queenside],
              ["Never Castled", f.castling.none],
            ].map(([lbl, d]) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${lbl} <span style="color:var(--text-dim)">(${d.pct}% of games)</span></span>
                  <span class="bar-val"><strong>${d.score_rate}%</strong> score</span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(d.score_rate)}" style="width:${d.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
          <div style="font-size:12px;color:var(--text-muted);font-weight:600;margin-bottom:8px;text-transform:uppercase">By Game Length</div>
          <div class="bar-list">
            ${Object.entries(f.length_buckets).map(([lbl, d]) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${lbl} <span style="color:var(--text-dim)">(${d.pct}%)</span></span>
                  <span class="bar-val"><strong>${d.score_rate}%</strong> score</span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(d.score_rate)}" style="width:${d.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Tilt &amp; Streak Curve (${label})</h2>
            <span class="card-note">Consecutive games within 30 min</span>
          </div>
          <div class="bar-list">
            ${f.tilt.map((t) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${esc(t.state)} <span style="color:var(--text-dim)">(${t.games})</span></span>
                  <span class="bar-val"><strong>${t.score_rate}%</strong> score</span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(t.score_rate)}" style="width:${t.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Performance by Time of Day &amp; Opponent Strength</h2>
          </div>
          <div class="bar-list" style="margin-bottom:16px">
            ${f.time_of_day.map((t) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${esc(t.window)} <span style="color:var(--text-dim)">(${t.games})</span></span>
                  <span class="bar-val"><strong>${t.score_rate}%</strong></span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(t.score_rate)}" style="width:${t.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
          <div style="font-size:12px;color:var(--text-muted);font-weight:600;margin-bottom:8px;text-transform:uppercase">Vs Opponent Rating</div>
          <div class="bar-list">
            ${f.opponent_diff.map((o) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label">${esc(o.bucket)} <span style="color:var(--text-dim)">(${o.games})</span></span>
                  <span class="bar-val"><strong>${o.score_rate}%</strong></span>
                </div>
                <div class="bar-track"><div class="bar-fill sky" style="width:${o.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Best &amp; Worst Openings as White (${label})</h2>
          </div>
          ${renderMiniOpeningTable("🏆 Top Scoring White", f.openings.white.best.slice(0, 5))}
          <div style="height:14px"></div>
          ${renderMiniOpeningTable("⚠️ Biggest White Leaks", f.openings.white.worst.slice(0, 5))}
        </div>
        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Best &amp; Worst Openings as Black (${label})</h2>
          </div>
          ${renderMiniOpeningTable("🏆 Top Scoring Black", f.openings.black.best.slice(0, 5))}
          <div style="height:14px"></div>
          ${renderMiniOpeningTable("⚠️ Biggest Black Leaks", f.openings.black.worst.slice(0, 5))}
        </div>
      </div>
    `;

    ChessUI.renderRatingChart(document.getElementById("rating-chart-box"), f.rating_history, chartColor);
    document.getElementById("btn-fmt-puzzles").addEventListener("click", () => {
      trainerState.fmt = fmt;
      trainerState.motif = "all";
      trainerState.phase = "all";
      trainerState.currentIdx = 0;
      resetPuzzleInteraction();
      navigate("trainer");
    });
  }

  function renderMiniOpeningTable(title, rows) {
    return `
      <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px">${title}</div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Opening</th><th>Games</th><th>Score</th></tr></thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td>${esc(r.name)}</td>
                <td>${r.games}</td>
                <td><span class="tag ${scoreClass(r.score_rate)}">${r.score_rate}%</span></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  /* ==================== 3. OPENINGS & USUAL MOVES PAGE ==================== */
  function renderOpeningsPage() {
    const f = full.formats[openingsState.fmt];
    const um = f.usual_moves;
    const opsRaw = f.openings[openingsState.color][openingsState.mode] || [];
    let ops = openingsState.search
      ? opsRaw.filter((o) => o.name.toLowerCase().includes(openingsState.search.toLowerCase()))
      : opsRaw.slice();
    if (openingsState.sortKey) {
      const k = openingsState.sortKey, dir = openingsState.sortDir;
      ops.sort((a, b) => {
        let av = a[k], bv = b[k];
        if (k === "eco" || k === "name") { av = String(av).toLowerCase(); bv = String(bv).toLowerCase(); return av < bv ? -dir : av > bv ? dir : 0; }
        return (Number(av) - Number(bv)) * dir;
      });
    }
    const sortableCols = [["eco", "ECO"], ["name", "Opening Name"], ["games", "Games"], [null, "W / D / L"], ["score_rate", "Score Rate"], ["avg_moves", "Avg Moves"]];
    const arrow = (k) => openingsState.sortKey === k ? (openingsState.sortDir === 1 ? " ▲" : " ▼") : "";

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">📖 Openings &amp; Usual Moves Explorer</h1>
          <p class="page-subtitle">Your exact move habits, most frequent opening sequences, highest-scoring weapons, and repertoire leaks.</p>
        </div>
      </div>

      <div class="controls-row">
        <div class="seg-group" id="op-fmt-seg">
          ${["overall", "rapid", "blitz", "bullet"].map((k) => `
            <button class="seg-btn ${openingsState.fmt === k ? "active" : ""}" data-fmt="${k}">
              ${k === "overall" ? "All Formats" : k[0].toUpperCase() + k.slice(1)}
            </button>
          `).join("")}
        </div>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="card-header"><h2 class="card-title">⬜ Your Usual 1st Move (White)</h2></div>
          <div class="bar-list">
            ${um.white_first.slice(0, 6).map((m) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label mono">1. ${esc(m.move)}</span>
                  <span class="bar-val">${m.games.toLocaleString()} games • <strong>${m.score_rate}%</strong></span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(m.score_rate)}" style="width:${m.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">⬛ Your Reply to 1. e4</h2></div>
          <div class="bar-list">
            ${um.black_vs_e4.slice(0, 6).map((m) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label mono">1... ${esc(m.move)}</span>
                  <span class="bar-val">${m.games.toLocaleString()} games • <strong>${m.score_rate}%</strong></span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(m.score_rate)}" style="width:${m.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h2 class="card-title">⬛ Your Reply to 1. d4</h2></div>
          <div class="bar-list">
            ${um.black_vs_d4.slice(0, 6).map((m) => `
              <div class="bar-row">
                <div class="bar-top">
                  <span class="bar-label mono">1... ${esc(m.move)}</span>
                  <span class="bar-val">${m.games.toLocaleString()} games • <strong>${m.score_rate}%</strong></span>
                </div>
                <div class="bar-track"><div class="bar-fill ${barColor(m.score_rate)}" style="width:${m.score_rate}%"></div></div>
              </div>
            `).join("")}
          </div>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header"><h2 class="card-title">Most Frequent 2-Move Sequences (White)</h2></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Sequence</th><th>Games</th><th>W / D / L</th><th>Score</th></tr></thead>
              <tbody>
                ${um.white_lines.slice(0, 8).map((l) => `
                  <tr>
                    <td class="mono">${esc(l.move)}</td>
                    <td>${l.games}</td>
                    <td>${l.wins} / ${l.draws} / ${l.losses}</td>
                    <td><span class="tag ${scoreClass(l.score_rate)}">${l.score_rate}%</span></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h2 class="card-title">Most Frequent 2-Move Sequences (Black)</h2></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Sequence</th><th>Games</th><th>W / D / L</th><th>Score</th></tr></thead>
              <tbody>
                ${um.black_lines.slice(0, 8).map((l) => `
                  <tr>
                    <td class="mono">${esc(l.move)}</td>
                    <td>${l.games}</td>
                    <td>${l.wins} / ${l.draws} / ${l.losses}</td>
                    <td><span class="tag ${scoreClass(l.score_rate)}">${l.score_rate}%</span></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Opening Repertoire Breakdown</h2>
          <div class="controls-row" style="margin-bottom:0">
            <div class="seg-group" id="op-color-seg">
              <button class="seg-btn ${openingsState.color === "white" ? "active" : ""}" data-col="white">White</button>
              <button class="seg-btn ${openingsState.color === "black" ? "active" : ""}" data-col="black">Black</button>
            </div>
            <div class="seg-group" id="op-mode-seg">
              <button class="seg-btn ${openingsState.mode === "most_played" ? "active" : ""}" data-mode="most_played">Most Played</button>
              <button class="seg-btn ${openingsState.mode === "best" ? "active" : ""}" data-mode="best">Best Scoring</button>
              <button class="seg-btn ${openingsState.mode === "worst" ? "active" : ""}" data-mode="worst">Biggest Leaks</button>
            </div>
            <input class="input-search" id="op-search" placeholder="Filter opening..." value="${esc(openingsState.search)}" />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                ${sortableCols.map(([k, lbl]) => k
                  ? `<th class="th-sort ${openingsState.sortKey === k ? "active" : ""}" data-sort="${k}">${lbl}${arrow(k)}</th>`
                  : `<th>${lbl}</th>`).join("")}
              </tr>
            </thead>
            <tbody>
              ${ops.map((o) => `
                <tr>
                  <td class="mono" style="color:var(--text-dim)">${esc(o.eco)}</td>
                  <td style="font-weight:600">${esc(o.name)}</td>
                  <td>${o.games}</td>
                  <td>${o.wins} / ${o.draws} / ${o.losses}</td>
                  <td><span class="tag ${scoreClass(o.score_rate)}">${o.score_rate}%</span></td>
                  <td>${o.avg_moves}</td>
                </tr>
              `).join("") || `<tr><td colspan="6" style="color:var(--text-muted)">No matching openings.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelectorAll("#op-fmt-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { openingsState.fmt = b.dataset.fmt; renderOpeningsPage(); });
    });
    root.querySelectorAll("#op-color-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { openingsState.color = b.dataset.col; renderOpeningsPage(); });
    });
    root.querySelectorAll("#op-mode-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { openingsState.mode = b.dataset.mode; renderOpeningsPage(); });
    });
    document.getElementById("op-search").addEventListener("input", (e) => {
      openingsState.search = e.target.value;
      renderOpeningsPage();
    });
    root.querySelectorAll(".th-sort").forEach((th) => {
      th.addEventListener("click", () => {
        const k = th.dataset.sort;
        if (openingsState.sortKey === k) openingsState.sortDir *= -1;
        else { openingsState.sortKey = k; openingsState.sortDir = (k === "eco" || k === "name") ? 1 : -1; }
        renderOpeningsPage();
      });
    });
  }

  /* ==================== 4. INTERACTIVE TACTICS & BLUNDER LAB ==================== */
  function getFilteredPuzzles() {
    const now = Date.now();
    return stockfish.puzzles.filter((p) => {
      if (trainerState.fmt !== "all" && p.tc !== trainerState.fmt) return false;
      if (trainerState.motif !== "all" && p.motif !== trainerState.motif) return false;
      if (trainerState.phase !== "all" && p.phase !== trainerState.phase) return false;
      const pr = progFor(p.id);
      if (trainerState.status === "unsolved" && pr.solved) return false;
      if (trainerState.status === "failed" && !(pr.wrong > 0 && !pr.solved)) return false;
      if (trainerState.status === "due" && !(pr.attempts > 0 && pr.due <= now)) return false;
      return true;
    });
  }

  function dueCount() {
    const now = Date.now();
    return stockfish.puzzles.filter((p) => { const pr = progFor(p.id); return pr.attempts > 0 && pr.due <= now; }).length;
  }

  function resetPuzzleInteraction() {
    trainerState.selectedSq = null;
    trainerState.hintSq = null;
    trainerState.revealed = false;
    trainerState.feedback = null;
    trainerState.pvIndex = 0;
    trainerState.pendingPromo = null;
    trainerState._revealCounted = false;
  }

  function motifAccuracy() {
    // {motif: {seen, solved}} from persistent progress
    const acc = {};
    stockfish.puzzles.forEach((p) => {
      const pr = progFor(p.id);
      if (pr.attempts === 0) return;
      acc[p.motif] = acc[p.motif] || { seen: 0, solved: 0 };
      acc[p.motif].seen += 1;
      if (pr.solved) acc[p.motif].solved += 1;
    });
    return acc;
  }

  function renderTrainerPage() {
    const allMotifs = [...new Set(stockfish.puzzles.map((p) => p.motif))].sort();
    const list = getFilteredPuzzles();
    if (trainerState.currentIdx >= list.length) trainerState.currentIdx = 0;
    const pz = list[trainerState.currentIdx] || null;
    const total = stockfish.puzzles.length;
    const firstTryPct = session.attempts ? Math.round((session.firstTry / Math.max(session.solved, 1)) * 100) : 0;

    // Position currently shown on the board (solve position, or stepped through the PV during review)
    let shownFenForEngine = pz ? pz.fen : null;
    if (pz && trainerState.revealed && trainerState.pvIndex > 0) {
      try { const gp = new MiniChess(pz.fen); for (let i = 0; i < trainerState.pvIndex; i++) { if (!gp.moveSan(pz.pv_san[i])) break; } shownFenForEngine = gp.fen(); } catch (e) { /* keep base */ }
    }
    if (engine.status === "unknown") probeEngine();

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🎯 Personalized Tactics &amp; Blunder Lab</h1>
          <p class="page-subtitle">
            Real positions from <strong>your own games</strong> where Stockfish 19 found a decisive move or caught a blunder.
            Click or drag a piece to its square — legal moves are shown, and you can play out the engine line after solving.
          </p>
        </div>
        <div class="tag good" style="font-size:14px;padding:7px 14px">
          Solved: ${solvedCount()} / ${total}
        </div>
      </div>

      <div class="stat-strip">
        <div class="stat-chip"><span class="stat-k">Session solved</span><span class="stat-v">${session.solved}</span></div>
        <div class="stat-chip"><span class="stat-k">Attempts</span><span class="stat-v">${session.attempts}</span></div>
        <div class="stat-chip"><span class="stat-k">First-try</span><span class="stat-v">${firstTryPct}%</span></div>
        <div class="stat-chip"><span class="stat-k">Current streak</span><span class="stat-v">${session.streak}🔥</span></div>
        <div class="stat-chip"><span class="stat-k">Best streak</span><span class="stat-v">${session.bestStreak}</span></div>
        <div class="stat-chip"><span class="stat-k">Review due</span><span class="stat-v">${dueCount()}</span></div>
      </div>

      <div class="controls-row">
        <div class="seg-group" id="tr-fmt-seg">
          ${["all", "rapid", "blitz", "bullet"].map((k) => `
            <button class="seg-btn ${trainerState.fmt === k ? "active" : ""}" data-fmt="${k}">
              ${k === "all" ? "All Formats" : k[0].toUpperCase() + k.slice(1)}
            </button>
          `).join("")}
        </div>

        <div class="seg-group" id="tr-status-seg">
          ${[["all", "All"], ["unsolved", "Unsolved"], ["failed", "Failed"], ["due", "Review due"]].map(([k, lbl]) => `
            <button class="seg-btn ${trainerState.status === k ? "active" : ""}" data-status="${k}">${lbl}</button>
          `).join("")}
        </div>

        <select class="select-box" id="tr-motif-sel" aria-label="Filter by motif">
          <option value="all">All Motifs (${total})</option>
          ${allMotifs.map((m) => `<option value="${esc(m)}" ${trainerState.motif === m ? "selected" : ""}>${esc(m)}</option>`).join("")}
        </select>

        <select class="select-box" id="tr-phase-sel" aria-label="Filter by phase">
          <option value="all">All Phases</option>
          ${["opening", "middlegame", "endgame"].map((ph) => `
            <option value="${ph}" ${trainerState.phase === ph ? "selected" : ""}>${ph[0].toUpperCase() + ph.slice(1)}</option>
          `).join("")}
        </select>
      </div>

      ${!pz ? `<div class="card">No puzzles match this filter. Try "All" status or a different motif/phase.</div>` : `
        <div class="trainer-grid">
          <div class="board-shell">
            <div class="board-top-bar">
              <span><strong>${esc(pz.opponent)}</strong> (${pz.opp_rating})</span>
              <span class="tag info" style="text-transform:uppercase">${esc(pz.tc)}</span>
            </div>
            <div id="trainer-board"></div>
            <div class="board-bottom-bar">
              <span><strong>saumitraphatak</strong> (${pz.my_rating}) • ${pz.color === "white" ? "White to move" : "Black to move"}</span>
              <span>
                <button class="btn tiny" id="btn-flip" title="Flip board">⇅ Flip</button>
                Move ${pz.move_number}
              </span>
            </div>
            ${trainerState.revealed ? `
              <div class="pv-bar">
                <span class="pv-label">Game line</span>
                <button class="btn tiny" id="pv-start" title="Start of line">⏮</button>
                <button class="btn tiny" id="pv-prev" title="Previous move">◀</button>
                <span class="pv-pos mono">${trainerState.pvIndex} / ${pz.pv_san.length}</span>
                <button class="btn tiny" id="pv-next" title="Next move">▶</button>
                <span class="pv-moves mono">${pz.pv_san.map((s, i) => `<span class="${i < trainerState.pvIndex ? "pv-done" : ""}">${esc(s)}</span>`).join(" ")}</span>
              </div>
            ` : ""}
            ${engine.status === "ok" ? (() => {
              const ev = engine.eval && engine.eval.fen === shownFenForEngine ? engine.eval : null;
              return `
              <div class="engine-panel">
                <div class="engine-row">
                  <span class="pv-label">🔎 Live engine</span>
                  <button class="btn tiny" id="btn-analyze">Analyze position</button>
                  <span class="engine-name mono">${esc(engine.name || "Stockfish")}</span>
                </div>
                ${ev && ev.loading ? `<div class="engine-out mono">Analyzing at depth ${engine.depth}…</div>` : ""}
                ${ev && ev.error ? `<div class="engine-out error">Engine error: ${esc(ev.error)}</div>` : ""}
                ${ev && ev.data ? `
                  <div class="engine-out">
                    <strong class="mono">${fmtEngineScore(ev.data.score)}</strong>
                    at depth ${ev.data.depth ?? engine.depth} •
                    best <strong class="mono">${esc(pvToSan(shownFenForEngine, (ev.data.pv || []).slice(0, 1)) || ev.data.bestmove || "")}</strong><br/>
                    <span style="color:var(--text-muted)">line: <span class="mono">${esc(pvToSan(shownFenForEngine, ev.data.pv || []))}</span></span>
                  </div>` : ""}
              </div>`;
            })() : ""}
          </div>

          <div class="card" style="margin-bottom:0">
            <div class="card-header">
              <div>
                <span class="tag warn">${esc(pz.motif)}</span>
                <span class="tag info" style="margin-left:6px;text-transform:capitalize">${esc(pz.phase)}</span>
                ${progFor(pz.id).solved ? `<span class="tag good" style="margin-left:6px">✅ Solved</span>` : progFor(pz.id).wrong > 0 ? `<span class="tag bad" style="margin-left:6px">Missed ${progFor(pz.id).wrong}×</span>` : ""}
              </div>
              <span class="card-note">Puzzle ${trainerState.currentIdx + 1} of ${list.length}</span>
            </div>

            <div style="font-size:14px;font-weight:600;margin-bottom:4px">${esc(pz.opening)}</div>
            <div class="card-note" style="margin-bottom:14px">
              Played on ${esc(pz.date)} • Game result: <strong style="text-transform:capitalize">${esc(pz.outcome)}</strong> • Eval before move: <strong class="mono">${fmtEval(pz.cp_before, pz.mate_before)}</strong>
            </div>

            ${trainerState.pendingPromo ? `
              <div class="feedback-box info">
                <strong>Promote to:</strong>
                <div class="promo-row">
                  ${["q", "r", "b", "n"].map((pp) => `<button class="btn promo-btn" data-promo="${pp}">${{ q: "♛ Queen", r: "♜ Rook", b: "♝ Bishop", n: "♞ Knight" }[pp]}</button>`).join("")}
                </div>
              </div>
            ` : trainerState.feedback ? `
              <div class="feedback-box ${trainerState.feedback.type}">${trainerState.feedback.html}</div>
            ` : `
              <div class="feedback-box">
                Find the best move for <strong>${pz.color === "white" ? "White" : "Black"}</strong>.
                (In the game you played a move that dropped <strong>${(pz.cp_loss / 100).toFixed(1)} pawns</strong>.)
              </div>
            `}

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
              ${!trainerState.revealed ? `
                <button class="btn amber" id="btn-hint">💡 Hint</button>
                <button class="btn" id="btn-reveal">👁️ Show Solution</button>
              ` : ""}
              <button class="btn primary" id="btn-next">Next Puzzle →</button>
              <a class="pill-link ${navigator.onLine ? "" : "disabled"}" id="game-link" href="${esc(pz.url)}" target="_blank" rel="noopener"
                 title="${navigator.onLine ? "Open the full game on Chess.com" : "You're offline — reconnect to open the game"}">Open Game ↗</a>
            </div>

            <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em">
              Queue (${list.length} puzzles)
            </div>
            <div class="puzzle-list-mini">
              ${list.map((item, idx) => {
                const ip = progFor(item.id);
                return `
                <button class="puzzle-row-btn ${idx === trainerState.currentIdx ? "active" : ""} ${ip.solved ? "solved" : ""}" data-pidx="${idx}">
                  <span>
                    ${ip.solved ? "✅ " : ip.wrong > 0 ? "❌ " : ""}
                    <strong>#${item.id}</strong> ${esc(item.motif)}
                  </span>
                  <span style="color:var(--text-dim)">${item.tc.toUpperCase()} • -${(item.cp_loss / 100).toFixed(1)}</span>
                </button>
              `;
              }).join("")}
            </div>

            ${(() => {
              const acc = motifAccuracy();
              const rows = Object.entries(acc).sort((a, b) => b[1].seen - a[1].seen);
              if (!rows.length) return "";
              return `
                <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border)">
                  <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:8px">Your accuracy by motif</div>
                  <div class="bar-list">
                    ${rows.map(([m, d]) => {
                      const rate = Math.round((d.solved / d.seen) * 100);
                      return `
                        <div class="bar-row">
                          <div class="bar-top">
                            <span class="bar-label">${esc(m)}</span>
                            <span class="bar-val">${d.solved}/${d.seen} • <strong>${rate}%</strong></span>
                          </div>
                          <div class="bar-track"><div class="bar-fill ${rate >= 70 ? "" : rate >= 45 ? "amber" : "rose"}" style="width:${rate}%"></div></div>
                        </div>`;
                    }).join("")}
                  </div>
                </div>`;
            })()}
          </div>
        </div>
      `}
    `;

    // ---- wire filters ----
    root.querySelectorAll("#tr-fmt-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { trainerState.fmt = b.dataset.fmt; trainerState.currentIdx = 0; resetPuzzleInteraction(); renderTrainerPage(); });
    });
    root.querySelectorAll("#tr-status-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { trainerState.status = b.dataset.status; trainerState.currentIdx = 0; resetPuzzleInteraction(); renderTrainerPage(); });
    });
    document.getElementById("tr-motif-sel").addEventListener("change", (e) => {
      trainerState.motif = e.target.value; trainerState.currentIdx = 0; resetPuzzleInteraction(); renderTrainerPage();
    });
    document.getElementById("tr-phase-sel").addEventListener("change", (e) => {
      trainerState.phase = e.target.value; trainerState.currentIdx = 0; resetPuzzleInteraction(); renderTrainerPage();
    });

    if (!pz) return;

    // Offline game link guard
    const gl = document.getElementById("game-link");
    if (gl && !navigator.onLine) gl.addEventListener("click", (e) => e.preventDefault());

    const myPrefix = pz.color === "white" ? "w" : "b";
    const flipped = (typeof trainerState.flipOverride === "boolean") ? trainerState.flipOverride : (pz.color === "black");

    // Position currently shown (solve position, or stepped through the PV during review)
    const solveGame = new MiniChess(pz.fen);
    let shownFen = pz.fen;
    let lastMove = null;
    let legalDests = [];
    const arrows = [];
    const highlightGood = [];
    const highlightBad = [];

    if (trainerState.revealed) {
      const gp = new MiniChess(pz.fen);
      for (let i = 0; i < trainerState.pvIndex; i++) {
        const m = gp.moveSan(pz.pv_san[i]);
        if (!m) break;
        lastMove = { from: m.fromName, to: m.toName };
      }
      shownFen = gp.fen();
      if (trainerState.pvIndex === 0) {
        const bF = pz.best_uci.slice(0, 2), bT = pz.best_uci.slice(2, 4);
        const pF = pz.played_uci.slice(0, 2), pT = pz.played_uci.slice(2, 4);
        arrows.push({ from: bF, to: bT, color: "#10b981" });
        if (pz.played_uci.slice(0, 4) !== pz.best_uci.slice(0, 4)) arrows.push({ from: pF, to: pT, color: "#f43f5e" });
        highlightGood.push(bF, bT);
        if (pz.played_uci.slice(0, 4) !== pz.best_uci.slice(0, 4)) highlightBad.push(pF, pT);
      }
    } else if (trainerState.selectedSq) {
      legalDests = solveGame.legalDestinations(trainerState.selectedSq).map((d) => d.to);
    }
    // Live-engine best-move arrow (blue) for the currently shown position
    if (engine.eval && engine.eval.fen === shownFenForEngine && engine.eval.data) {
      const bm = (engine.eval.data.pv && engine.eval.data.pv[0]) || engine.eval.data.bestmove;
      if (bm && bm.length >= 4) arrows.push({ from: bm.slice(0, 2), to: bm.slice(2, 4), color: "#38bdf8" });
    }
    if (trainerState.hintSq && !trainerState.revealed) { /* hintSq rendered below */ }

    function finalizeMove(from, to, promo) {
      const attempt4 = from + to;
      const bestNoPromo = pz.best_uci.slice(0, 4);
      const playedNoPromo = pz.played_uci.slice(0, 4);
      const bestPromo = pz.best_uci.length > 4 ? pz.best_uci[4] : null;
      const playedPromo = pz.played_uci.length > 4 ? pz.played_uci[4] : null;
      const correct = attempt4 === bestNoPromo && (bestPromo ? promo === bestPromo : true);
      const played = attempt4 === playedNoPromo && (playedPromo ? promo === playedPromo : true);

      // SAN of the attempt, for nicer feedback
      let attemptSan = attempt4;
      try { const c = new MiniChess(pz.fen); const mm = c.move(from + to + (promo || "")); if (mm) attemptSan = mm.san; } catch (e) { /* ignore */ }

      trainerState.selectedSq = null;
      trainerState.pendingPromo = null;

      if (correct) {
        recordAttempt(pz, true);
        trainerState.revealed = true;
        trainerState.pvIndex = 0;
        trainerState.feedback = {
          type: "success",
          html: `<strong>✅ Correct — ${esc(pz.best_san)}</strong> is Stockfish 19's top move!<br/>
            <span style="opacity:0.9">Engine line: <span class="mono">${esc(pz.pv_san.join(" "))}</span>. In the game you played <span class="mono">${esc(pz.played_san)}</span> (dropping ${(pz.cp_loss / 100).toFixed(1)} pawns). Use the ▶ stepper to play out the line.</span>`,
        };
      } else if (played) {
        recordAttempt(pz, false);
        trainerState.feedback = {
          type: "error",
          html: `<strong>⚠️ That's the exact move you played in the game (${esc(pz.played_san)}).</strong><br/>
            It drops the eval from <span class="mono">${fmtEval(pz.cp_before, pz.mate_before)}</span> to <span class="mono">${fmtEval(pz.cp_after, null)}</span>. Look for a sharper move, or use Hint.`,
        };
      } else {
        recordAttempt(pz, false);
        trainerState.feedback = {
          type: "error",
          html: `<strong>Not the key move (${esc(attemptSan)}).</strong> Look again for the <em>${esc(pz.motif)}</em> idea, or click <strong>Hint</strong>.`,
        };
      }
      renderTrainerPage();
    }

    function attemptMove(from, to) {
      if (trainerState.revealed) return;
      if (!solveGame.isLegal(from, to)) {
        // illegal — ignore silently but keep selection cleared
        trainerState.selectedSq = null;
        renderTrainerPage();
        return;
      }
      const piece = solveGame.get(from);
      const toRank = to[1];
      const isPromo = piece && piece.toUpperCase() === "P" && (toRank === "8" || toRank === "1");
      if (isPromo) { trainerState.pendingPromo = { from, to }; renderTrainerPage(); return; }
      finalizeMove(from, to, null);
    }

    ChessUI.renderBoard(document.getElementById("trainer-board"), {
      fen: shownFen,
      flipped,
      selectedSq: trainerState.revealed ? null : trainerState.selectedSq,
      hintSq: trainerState.revealed ? null : trainerState.hintSq,
      legalDests,
      lastMove,
      highlightGood,
      highlightBad,
      arrows,
      onSquareClick: (sq, piece) => {
        if (trainerState.revealed || trainerState.pendingPromo) return;
        if (!trainerState.selectedSq) {
          if (piece && piece.startsWith(myPrefix)) { trainerState.selectedSq = sq; renderTrainerPage(); }
          return;
        }
        if (sq === trainerState.selectedSq) { trainerState.selectedSq = null; renderTrainerPage(); return; }
        if (piece && piece.startsWith(myPrefix)) { trainerState.selectedSq = sq; renderTrainerPage(); return; }
        attemptMove(trainerState.selectedSq, sq);
      },
      onMove: (from, to) => {
        if (trainerState.revealed || trainerState.pendingPromo) return;
        const piece = solveGame.get(from);
        if (!piece || !piece.startsWith(myPrefix)) return;
        attemptMove(from, to);
      },
    });

    // ---- buttons ----
    const flipBtn = document.getElementById("btn-flip");
    if (flipBtn) flipBtn.addEventListener("click", () => {
      trainerState.flipOverride = !flipped;
      renderTrainerPage();
    });

    const analyzeBtn = document.getElementById("btn-analyze");
    if (analyzeBtn) analyzeBtn.addEventListener("click", () => analyzePosition(shownFenForEngine));

    if (!trainerState.revealed) {
      const hintBtn = document.getElementById("btn-hint");
      if (hintBtn) hintBtn.addEventListener("click", () => {
        trainerState.hintSq = pz.best_uci.slice(0, 2);
        trainerState.feedback = { type: "info", html: `<strong>💡 Hint:</strong> move the piece on <strong class="mono">${pz.best_uci.slice(0, 2)}</strong>.` };
        renderTrainerPage();
      });
      const revealBtn = document.getElementById("btn-reveal");
      if (revealBtn) revealBtn.addEventListener("click", () => {
        if (!progFor(pz.id).solved && !trainerState._revealCounted) { recordAttempt(pz, false); trainerState._revealCounted = true; }
        trainerState.revealed = true;
        trainerState.pvIndex = 0;
        trainerState.feedback = {
          type: "info",
          html: `<strong>🟢 Best: <span class="mono">${esc(pz.best_san)}</span></strong> (green) • <strong>🔴 You played: <span class="mono">${esc(pz.played_san)}</span></strong> (red)<br/>
            Engine PV: <span class="mono">${esc(pz.pv_san.join(" "))}</span> • Eval swing: <span class="mono">${fmtEval(pz.cp_before, pz.mate_before)} → ${fmtEval(pz.cp_after, null)}</span>`,
        };
        renderTrainerPage();
      });
    } else {
      const atStart = () => { trainerState.pvIndex = 0; renderTrainerPage(); };
      const prev = () => { trainerState.pvIndex = Math.max(0, trainerState.pvIndex - 1); renderTrainerPage(); };
      const next = () => { trainerState.pvIndex = Math.min(pz.pv_san.length, trainerState.pvIndex + 1); renderTrainerPage(); };
      const s = document.getElementById("pv-start"); if (s) s.addEventListener("click", atStart);
      const p = document.getElementById("pv-prev"); if (p) p.addEventListener("click", prev);
      const n = document.getElementById("pv-next"); if (n) n.addEventListener("click", next);
    }

    // promotion chooser
    root.querySelectorAll(".promo-btn").forEach((b) => {
      b.addEventListener("click", () => {
        const pend = trainerState.pendingPromo;
        if (!pend) return;
        finalizeMove(pend.from, pend.to, b.dataset.promo);
      });
    });

    document.getElementById("btn-next").addEventListener("click", () => {
      trainerState.currentIdx = (trainerState.currentIdx + 1) % list.length;
      resetPuzzleInteraction();
      renderTrainerPage();
    });

    root.querySelectorAll(".puzzle-row-btn").forEach((b) => {
      b.addEventListener("click", () => {
        trainerState.currentIdx = parseInt(b.dataset.pidx, 10);
        resetPuzzleInteraction();
        renderTrainerPage();
      });
    });
  }

  // Initial render
  render();
})();
