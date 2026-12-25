var safeStore = window.safeStore || (window.safeStore = (function () { try { var s = window.localStorage; s.getItem('x'); return s; } catch (e) { var m = {}; return { getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } }; } })());
(function () {
  const defaultBundle = {
    username: window.CHESS_DATA.full.username,
    isDefault: true,
    data: window.CHESS_DATA,
    activity: (typeof window !== "undefined" && window.CHESS_ACTIVITY) ? window.CHESS_ACTIVITY : null,
    extras: (typeof window !== "undefined" && window.CHESS_EXTRAS) ? window.CHESS_EXTRAS : null,
  };
  let full = defaultBundle.data.full;
  let stockfish = defaultBundle.data.stockfish;
  function platformLabel() { return (full && full.platform === "lichess") ? "Lichess" : "Chess.com"; }
  let highlights = defaultBundle.data.highlights;
  let activity = defaultBundle.activity;
  let isDefaultProfile = true;
  const root = document.getElementById("page-root");

  function syncSidebarAndSwitcher() {
    const uname = full.profile.username || full.username || "saumitraphatak";
    document.title = `${uname}'s Chess Coach — ${full.total_standard_3formats.toLocaleString()} Games Analyzed`;
    document.getElementById("sidebar-username").textContent = uname;
    document.getElementById("badge-rapid").textContent = full.formats.rapid.current_rating || "—";
    document.getElementById("badge-blitz").textContent = full.formats.blitz.current_rating || "—";
    document.getElementById("badge-bullet").textContent = full.formats.bullet.current_rating || "—";
    document.getElementById("badge-puzzles").textContent = stockfish.puzzles.length;
    const badgeTheater = document.getElementById("badge-theater");
    if (badgeTheater && highlights && highlights.games) badgeTheater.textContent = highlights.games.length;
    const badgeBril = document.getElementById("badge-brilliance");
    if (badgeBril && window.CHESS_EXTRAS && window.CHESS_EXTRAS.brilliance) badgeBril.textContent = window.CHESS_EXTRAS.brilliance.length;
    const badgeGhost = document.getElementById("badge-ghost");
    if (badgeGhost && window.CHESS_EXTRAS && window.CHESS_EXTRAS.ghosts) badgeGhost.textContent = window.CHESS_EXTRAS.ghosts.length;
    const pillText = document.getElementById("engine-pill-text");
    if (pillText) pillText.textContent = stockfish.browser_mode ? `Live Browser Mode • ${platformLabel()} API` : "Stockfish 19 + Full Archive";
    document.getElementById("sidebar-meta").textContent = stockfish.browser_mode
      ? `${full.total_standard_3formats.toLocaleString()} games • Live API`
      : `${full.total_standard_3formats.toLocaleString()} games • ${stockfish.total_games_analyzed} SF19 deep`;

    const psCur = document.getElementById("ps-current");
    if (psCur) psCur.textContent = `@${uname}`;
    const psTag = document.getElementById("ps-mode-tag");
    if (psTag) {
      psTag.textContent = stockfish.browser_mode
        ? `Live Browser • ${full.total_standard_3formats.toLocaleString()} games`
        : `Full Archive + SF19 • ${full.total_standard_3formats.toLocaleString()} games`;
      psTag.className = stockfish.browser_mode ? "tag good" : "tag info";
    }
    const psDot = document.getElementById("ps-dot");
    if (psDot) psDot.classList.toggle("live", !!stockfish.browser_mode);
    const psReset = document.getElementById("ps-reset-btn");
    if (psReset) psReset.classList.toggle("hidden", isDefaultProfile);
    const psShare = document.getElementById("ps-share-btn");
    if (psShare) psShare.classList.toggle("hidden", isDefaultProfile);
  }
  syncSidebarAndSwitcher();

  // State
  let currentPage = "overview";
  const openingsState = { fmt: "overall", color: "white", mode: "most_played", search: "", sortKey: null, sortDir: -1 };
  const overviewState = {
    heatFmt: "overall",
    welcomeDismissed: (() => { try { return safeStore.getItem("cc_welcome_dismissed") === "1"; } catch (e) { return false; } })(),
  };
  const theaterState = {
    cat: "all",
    idx: 0,
    ply: 0,
    playing: false,
    speed: 850,
    reel: false,
    cinema: false,
    studyMode: false,
    studyRevealed: false,
    flipOverride: null,
    timer: null,
    _cacheId: null,
    _cachePos: [],
  };
  function stopTheaterTimer() {
    if (theaterState.timer) { clearTimeout(theaterState.timer); theaterState.timer = null; }
    theaterState.playing = false;
  }
  function studyStorageKey() {
    const uname = (full.username || "saumitraphatak").toLowerCase();
    return uname === defaultBundle.username.toLowerCase() ? "cc_study_notes" : `cc_study_notes_${uname}`;
  }
  function loadStudyNotes() {
    try { return JSON.parse(safeStore.getItem(studyStorageKey()) || "{}") || {}; } catch (e) { return {}; }
  }
  function saveStudyNotes(notes) {
    try { safeStore.setItem(studyStorageKey(), JSON.stringify(notes)); } catch (e) { /* ignore */ }
  }
  const playbookState = {
    cat: "all",
    fmt: "all",
    committed: new Set(JSON.parse(safeStore.getItem("cc_playbook_committed") || "[]")),
  };
  function savePlaybook() {
    const uname = (full.username || "saumitraphatak").toLowerCase();
    const key = uname === defaultBundle.username.toLowerCase() ? "cc_playbook_committed" : `cc_playbook_committed_${uname}`;
    safeStore.setItem(key, JSON.stringify([...playbookState.committed]));
  }
  // ---- Puzzle progress (persistent) + spaced repetition (Leitner) ----
  // progress[id] = { solved, attempts, wrong, firstTry, box, lastSeen, due }
  const SRS_INTERVALS = [0, 1, 3, 7, 21]; // days per Leitner box (box 1..5 -> index 0..4)
  const DAY = 86400000;

  function progressStorageKey() {
    const uname = (full.username || "saumitraphatak").toLowerCase();
    return uname === defaultBundle.username.toLowerCase() ? "cc_puzzle_progress" : `cc_puzzle_progress_${uname}`;
  }

  function loadProgress() {
    const key = progressStorageKey();
    try {
      const raw = JSON.parse(safeStore.getItem(key) || "null");
      if (raw && typeof raw === "object") return raw;
    } catch (e) { /* ignore */ }
    // migrate old solved-only list only for default profile
    const map = {};
    if (key === "cc_puzzle_progress") {
      try {
        const old = JSON.parse(safeStore.getItem("cc_solved_puzzles") || "[]");
        old.forEach((id) => { map[id] = { solved: true, attempts: 1, wrong: 0, firstTry: true, box: 2, lastSeen: Date.now(), due: Date.now() + SRS_INTERVALS[1] * DAY }; });
      } catch (e) { /* ignore */ }
    }
    return map;
  }

  const MISS_TAGS = ["Didn't see threat", "Rushed / clock", "Miscalculated", "Tilt / focus"];

  function wpStorageKey() {
    const uname = (full.username || "saumitraphatak").toLowerCase();
    return uname === defaultBundle.username.toLowerCase() ? "cc_woodpecker" : `cc_woodpecker_${uname}`;
  }
  function defaultWp() {
    return { active: false, size: 20, round: 1, startedAt: null, ids: [], roundAttempted: {}, history: [] };
  }
  function loadWp() {
    try {
      const raw = JSON.parse(safeStore.getItem(wpStorageKey()) || "null");
      return (raw && typeof raw === "object") ? Object.assign(defaultWp(), raw) : defaultWp();
    } catch (e) { return defaultWp(); }
  }
  let wp = loadWp();
  let wpTimerId = null;
  function saveWp() {
    try { safeStore.setItem(wpStorageKey(), JSON.stringify(wp)); } catch (e) { /* ignore */ }
  }
  function fmtDuration(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }
  function stopWpTimer() {
    if (wpTimerId) { clearInterval(wpTimerId); wpTimerId = null; }
  }
  function startWpTimer() {
    stopWpTimer();
    if (!wp.active || !wp.startedAt || currentPage !== "trainer") return;
    wpTimerId = setInterval(() => {
      const el = document.getElementById("wp-timer");
      if (!el || currentPage !== "trainer" || !wp.active) { stopWpTimer(); return; }
      el.textContent = fmtDuration((Date.now() - wp.startedAt) / 1000);
    }, 1000);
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
    safeStore.setItem(progressStorageKey(), JSON.stringify(trainerState.progress));
  }

  function progFor(id) {
    return trainerState.progress[id] || { solved: false, attempts: 0, wrong: 0, firstTry: false, box: 1, lastSeen: 0, due: 0, missTag: null };
  }

  function missTagCounts() {
    const counts = {};
    Object.values(trainerState.progress).forEach((p) => {
      if (p && p.missTag) counts[p.missTag] = (counts[p.missTag] || 0) + 1;
    });
    return counts;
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
    if (wp.active && wp.ids.includes(pz.id) && !(pz.id in wp.roundAttempted)) {
      wp.roundAttempted[pz.id] = !!correct;
      saveWp();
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

  function rerenderEngineHost() {
    if (currentPage === "trainer") renderTrainerPage();
    else if (currentPage === "theater") renderTheaterPage();
  }

  function probeEngine() {
    if (engine.status !== "unknown" || !engineAvailable()) return;
    engine.status = "probing";
    fetch("/engine/health").then((r) => r.json()).then((d) => {
      engine.status = d && d.ok ? "ok" : "off";
      if (d && d.name) engine.name = d.name;
      if (d && d.default_depth) engine.depth = d.default_depth;
      rerenderEngineHost();
    }).catch(() => { engine.status = "off"; });
  }

  function analyzePosition(fen) {
    engine.eval = { fen, loading: true, data: null, error: null };
    rerenderEngineHost();
    fetch(`/engine/analyze?fen=${encodeURIComponent(fen)}&depth=${engine.depth}`)
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.ok) engine.eval = { fen, loading: false, data: null, error: (d && d.reason) || "analysis failed" };
        else engine.eval = { fen, loading: false, data: d, error: null };
        rerenderEngineHost();
      })
      .catch((e) => { engine.eval = { fen, loading: false, data: null, error: String(e) }; rerenderEngineHost(); });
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
    if (page !== "theater") stopTheaterTimer();
    if (window.ChessExtras) window.ChessExtras.stopTimers();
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
    else if (currentPage === "playbook") renderPlaybookPage();
    else if (currentPage === "openings") renderOpeningsPage();
    else if (currentPage === "trainer") renderTrainerPage();
    else if (currentPage === "theater") renderTheaterPage();
    else if (currentPage === "arena" && window.ChessArena) window.ChessArena.render(root);
    else if (currentPage === "play" && window.ChessArena) window.ChessArena.renderPlay(root);
    else if (currentPage === "ghost" && window.ChessExtras) window.ChessExtras.renderGhostPage(root, navigate);
    else if (currentPage === "brilliance" && window.ChessExtras) window.ChessExtras.renderBrilliancePage(root);
    else if (currentPage === "dna" && window.ChessExtras) window.ChessExtras.renderDnaPage(root);
    else if (currentPage === "rivals" && window.ChessExtras) window.ChessExtras.renderRivalsPage(root);
    else if (currentPage === "wrapped" && window.ChessExtras) window.ChessExtras.renderWrappedPage(root);
    else if (currentPage === "coach" && window.ChessCoachChat) window.ChessCoachChat.renderPage(root, navigate);
    else if (currentPage === "endgames" && window.ChessEndgames) window.ChessEndgames.renderPage(root);
  }

  /* ---- Activity heatmap (day x hour) ---- */
  function heatColor(rate, g, maxG) {
    if (g === 0 || rate == null) return "background:rgba(148,163,184,0.06)";
    const d = Math.max(-18, Math.min(18, rate - 50)) / 18;
    const vol = 0.35 + 0.65 * Math.min(1, g / (maxG || 1));
    const col = d >= 0
      ? `rgba(16,185,129,${(0.12 + 0.72 * d) * vol})`
      : `rgba(244,63,94,${(0.12 + 0.72 * -d) * vol})`;
    return "background:" + col;
  }

  function buildHeatmapCard(fmt) {
    const data = activity.formats[fmt] || activity.formats.overall;
    const labels = activity.weekday_labels;
    let maxG = 0;
    data.cells.forEach((row) => row.forEach((c) => { if (c.g > maxG) maxG = c.g; }));
    const hourHdr = Array.from({ length: 24 }, (_, h) => `<div class="heat-hhdr">${h % 3 === 0 ? h : ""}</div>`).join("");
    const rows = data.cells.map((row, wd) => `
      <div class="heat-rowlabel">${labels[wd]}</div>
      ${row.map((c, hr) => `<div class="heat-cell" style="${heatColor(c.r, c.g, maxG)}" data-wd="${wd}" data-hr="${hr}" data-g="${c.g}" data-r="${c.r == null ? "" : c.r}" tabindex="-1"></div>`).join("")}
    `).join("");
    let best = null, worst = null;
    data.cells.forEach((row, wd) => row.forEach((c, hr) => {
      if (c.g >= 25 && c.r != null) {
        if (!best || c.r > best.r) best = { wd, hr, ...c };
        if (!worst || c.r < worst.r) worst = { wd, hr, ...c };
      }
    }));
    const fmtCell = (x) => x ? `${labels[x.wd]} ${String(x.hr).padStart(2, "0")}:00 (${x.r}% over ${x.g})` : "—";
    return `
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">🗓️ When You Play Your Best</h2>
          <div class="seg-group" id="heat-fmt-seg">
            ${["overall", "rapid", "blitz", "bullet"].map((k) => `<button class="seg-btn ${overviewState.heatFmt === k ? "active" : ""}" data-hfmt="${k}">${k === "overall" ? "All" : k[0].toUpperCase() + k.slice(1)}</button>`).join("")}
          </div>
        </div>
        <div class="heat-wrap">
          <div class="heat-grid">
            <div class="heat-corner"></div>
            ${hourHdr}
            ${rows}
          </div>
        </div>
        <div class="heat-legend">
          <span>Score rate:</span>
          <span class="heat-swatch" style="background:rgba(244,63,94,0.7)"></span> lower
          <span class="heat-swatch" style="background:rgba(148,163,184,0.15)"></span> ~50%
          <span class="heat-swatch" style="background:rgba(16,185,129,0.7)"></span> higher
          <span style="margin-left:auto;color:var(--text-dim)">opacity = volume • times in ${esc(activity.tz)}</span>
        </div>
        <p class="card-note" style="margin-top:10px">
          Best window: <strong>${fmtCell(best)}</strong> • Toughest: <strong>${fmtCell(worst)}</strong>
          <span style="color:var(--text-dim)"> (cells with 25+ games)</span>
        </p>
      </div>`;
  }

  function wireHeatmap() {
    root.querySelectorAll("#heat-fmt-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { overviewState.heatFmt = b.dataset.hfmt; renderOverview(); });
    });
    const tip = document.getElementById("chart-tooltip");
    root.querySelectorAll(".heat-cell").forEach((cell) => {
      const show = (e) => {
        const g = +cell.dataset.g, r = cell.dataset.r;
        const wd = activity.weekday_labels[+cell.dataset.wd], hr = String(+cell.dataset.hr).padStart(2, "0");
        tip.innerHTML = g === 0
          ? `<div style="font-weight:700">${wd} ${hr}:00</div><div>No games</div>`
          : `<div style="font-weight:700;margin-bottom:2px">${wd} ${hr}:00</div><div>Score: <strong>${r}%</strong></div><div>${g} games</div>`;
        tip.classList.remove("hidden");
        tip.style.left = (e.clientX + 14) + "px";
        tip.style.top = (e.clientY - 12) + "px";
      };
      cell.addEventListener("mouseenter", show);
      cell.addEventListener("mousemove", show);
      cell.addEventListener("mouseleave", () => tip.classList.add("hidden"));
    });
  }

  /* ==================== 1. OVERVIEW PAGE ==================== */
  function buildWelcomeBanner() {
    const uname = full.profile.username || full.username || "saumitraphatak";
    const isLive = !!stockfish.browser_mode;
    const tiles = [
      { page: "openings", icon: "📊", title: "Format & Opening Analytics", desc: "Rating curves, tilt & streak cliffs, time-of-day heatmap, and your best/worst White & Black openings." },
      { page: "playbook", icon: "🧭", title: "Coach's Playbook & Blunder Lab", desc: isLive ? "12 personalized coaching rules mined straight from your game archive." : "12 data-backed rules + 150 interactive Stockfish 19 blunder puzzles from real games." },
      { page: "ghost", icon: "👻", title: "Play Your Ghost & Bot Arena", desc: "Play era-specific bots built from real opening repertoires, or pit bots in a round-robin arena." },
      { page: "theater", icon: "🎬", title: "Game Theater & Find Brilliance", desc: "Auto-replaying Hall of Fame upsets & masterpieces, plus interactive winning-shot puzzles." },
      { page: "dna", icon: "🧬", title: "Chess DNA & 8×8 Heatmaps", desc: "6-axis playing-style radar across years + square-by-square checkmate & capture maps." },
      { page: "wrapped", icon: "⚔️", title: "Rivals & Career Wrapped", desc: "Your biggest nemeses, highest rating scalps, and Spotify-style year-by-year highlights." },
    ];
    return `
      <div class="welcome-banner" id="welcome-banner">
        <div class="welcome-head">
          <div>
            <div class="welcome-eyebrow">👋 First Time Here? Quick Site Guide</div>
            <h2 class="welcome-title">${isLive ? `Exploring @${esc(uname)}'s Live Chess Coach` : "Your All-in-One Chess.com Analytics &amp; Training Studio"}</h2>
            <p class="welcome-sub">
              ${isLive
                ? `All 15 pages below are now tailored to <strong>@${esc(uname)}</strong> — computed 100% in your browser from ${platformLabel()}'s public API. Use <strong>🔗 Share</strong> above to copy a direct link to your stats.`
                : `You're viewing <strong>@saumitraphatak</strong>'s full 12,844-game archive + Stockfish 19 audit as a live showcase. Want to see <strong>your own</strong> games? Type any Chess.com username in the top bar — everything runs privately in your browser with zero sign-up.`}
            </p>
          </div>
          <button class="btn tiny" id="welcome-close-x" title="Hide guide (reopen anytime via ❓ Tour above)">✕ Hide</button>
        </div>
        <div class="welcome-grid">
          ${tiles.map((t) => `
            <button class="welcome-tile" data-jump="${t.page}">
              <div class="welcome-tile-head">
                <span>${t.icon} ${t.title}</span>
                <span class="welcome-tile-arrow">→</span>
              </div>
              <div class="welcome-tile-desc">${t.desc}</div>
            </button>
          `).join("")}
        </div>
        <div class="welcome-actions">
          ${!isLive ? `<button class="btn primary" id="welcome-try-user">🔍 Analyze My Chess.com Username</button>` : `<button class="btn" id="welcome-try-user">🔄 Try Another Username</button>`}
          <button class="btn" id="welcome-dismiss">Got it, hide guide</button>
          <span class="welcome-tip">Tip: click <strong>❓ Tour</strong> in the top bar anytime to reopen this guide.</span>
        </div>
      </div>
    `;
  }

  function renderOverview() {
    const ov = full.formats.overall;
    const rp = full.formats.rapid;
    const bl = full.formats.blitz;
    const bu = full.formats.bullet;
    const sfOv = stockfish.formats.overall;
    const sfR = stockfish.formats.rapid;
    const sfB = stockfish.formats.blitz;
    const isLive = !!stockfish.browser_mode;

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
    const leak = (label, obj) => obj ? `<strong>${esc(label)}</strong> (${obj.score_rate}% in ${obj.games} games)` : `<strong>${esc(label)}</strong>`;

    const c4ov = umFind("overall", "white_first", "c4");
    const c4rp = umFind("rapid", "white_first", "c4");
    const d4ov = umFind("overall", "white_first", "d4");
    const benoniRp = umFind("rapid", "black_vs_d4", "c5");
    const benoniOv = umFind("overall", "black_vs_d4", "c5");
    const kingsEnglish = opFind("rapid", "white", "kings english");
    const fourKnights = opFind("rapid", "white", "four knights quiet");
    const longRp = rp.length_buckets[LONG] || { score_rate: 0, games: 0 };
    const longBl = bl.length_buckets[LONG] || { score_rate: 0, games: 0 };
    const longOv = ov.length_buckets[LONG] || { score_rate: 0, games: 0 };
    const medOv = ov.length_buckets["Medium (20-35 moves)"] || { score_rate: 0 };

    // Pick the player's actual highest-volume format for tilt stats (never bias toward Rapid)
    const tiltCandidates = [["rapid", rp], ["blitz", bl], ["bullet", bu]];
    const tiltByVol = tiltCandidates.filter(([, x]) => x && x.games >= 15).sort((a, b) => b[1].games - a[1].games);
    const tiltFmt = (tiltByVol[0] && tiltByVol[0][0]) || tiltCandidates.sort((a, b) => (b[1].games || 0) - (a[1].games || 0))[0][0];
    const tiltFmtLabel = tiltFmt[0].toUpperCase() + tiltFmt.slice(1);
    const tiltFresh = tilt(tiltFmt, "fresh"), tilt2w = tilt(tiltFmt, "2+ wins"), tilt2l = tilt(tiltFmt, "after 2 losses"), tilt3l = tilt(tiltFmt, "3+ losses");
    const tiltDrop = (tiltFresh != null && tilt3l != null) ? (tiltFresh - tilt3l).toFixed(1) : "—";

    // weakness #4 live leaks
    const agincourt = opFind("overall", "white", "agincourt");
    const d4d5rp = umFind("rapid", "black_vs_d4", "d5");
    const smithMorra = opFind("blitz", "black", "smith morra gambit accepted");

    // Dynamic visitor-specific helpers for live browser mode
    const topWhiteFirst = (ov.usual_moves.white_first || [])[0] || null;
    const bestWhiteOp = (ov.openings.white.best || [])[0] || null;
    const bestBlackOp = (ov.openings.black.best || [])[0] || null;
    const worstWhiteOp = (ov.openings.white.worst || [])[0] || null;
    const worstBlackOp = (ov.openings.black.worst || [])[0] || null;
    const bestCastle = ov.castling.queenside.score_rate >= ov.castling.kingside.score_rate
      ? { label: "Queenside (O-O-O)", rate: ov.castling.queenside.score_rate, otherLabel: "kingside", otherRate: ov.castling.kingside.score_rate }
      : { label: "Kingside (O-O)", rate: ov.castling.kingside.score_rate, otherLabel: "queenside", otherRate: ov.castling.queenside.score_rate };
    const targetParts = [];
    [["Rapid", rp], ["Blitz", bl], ["Bullet", bu]]
      .filter(([, f]) => f.current_rating)
      .sort((a, b) => (b[1].games || 0) - (a[1].games || 0))
      .slice(0, 2)
      .forEach(([lbl, f]) => targetParts.push(`${Math.ceil((f.current_rating + 100) / 50) * 50} ${lbl}`));
    const roadTitle = `🗓️ Personalized 4-Week Road to ${targetParts.length ? targetParts.join(" / ") : "+100 Elo"}`;

    root.innerHTML = `
      ${!overviewState.welcomeDismissed ? buildWelcomeBanner() : ""}

      <div class="page-header">
        <div>
          <h1 class="page-title">Coach's Executive Report</h1>
          <p class="page-subtitle">
            Full analysis of <strong>${ov.games.toLocaleString()}</strong> standard ${platformLabel()} games for <strong>@${esc(full.profile.username)}</strong> across Rapid, Blitz &amp; Bullet${isLive ? " (computed live in your browser)" : ` + Stockfish 19 deep tactical audit on ${stockfish.total_games_analyzed} recent games`}.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="btn-print">🖨️ Print / Save as PDF</button>
          <a class="pill-link ${navigator.onLine ? "" : "disabled"}" href="${esc(full.profile.url)}" target="_blank" rel="noopener"
             title="${navigator.onLine ? `Open your ${platformLabel()} profile` : `You're offline — reconnect to open ${platformLabel()}`}">
            View @${esc(full.profile.username)} on ${platformLabel()} ↗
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
                <span style="font-size:32px;font-weight:800;letter-spacing:-0.02em">${f.current_rating || "—"}</span>
                <span style="font-size:13px;color:var(--amber);font-weight:600">Peak ${f.peak_rating || "—"}</span>
              </div>
              <div class="wdl-bar" style="margin-bottom:8px">
                <div class="wdl-w" style="width:${f.win_rate}%"></div>
                <div class="wdl-d" style="width:${f.draw_rate}%"></div>
                <div class="wdl-l" style="width:${f.loss_rate}%"></div>
              </div>
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted)">
                <span>W ${f.win_rate}% • D ${f.draw_rate}% • L ${f.loss_rate}%</span>
                <span>${isLive ? `Score ${f.score_rate}%` : `ACPL ${s.acpl}`}</span>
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
            ${isLive ? `
            <div class="insight-item">
              <div class="insight-title">
                <span>1. Best Where It Counts</span>
                <span class="tag good">${ov.color_stats.white.score_rate >= ov.color_stats.black.score_rate ? "White " + ov.color_stats.white.score_rate + "%" : "Black " + ov.color_stats.black.score_rate + "%"}</span>
              </div>
              <div class="insight-body">
                You score <strong>${ov.color_stats.white.score_rate}%</strong> with White and <strong>${ov.color_stats.black.score_rate}%</strong> with Black across ${ov.games.toLocaleString()} loaded games.
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>2. Long-Game &amp; Endgame Performance</span>
                <span class="tag good">${longOv.score_rate}% Overall</span>
              </div>
              <div class="insight-body">
                In games reaching 36+ moves, you score <strong>${longOv.score_rate}% overall</strong>${rp.games >= 10 ? ` (${longRp.score_rate}% in Rapid)` : ""}${bl.games >= 10 ? ` (${longBl.score_rate}% in Blitz)` : ""} compared to <strong>${medOv.score_rate}%</strong> in 20–35 move games.
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>3. Top White Weapon${topWhiteFirst ? `: 1. ${esc(topWhiteFirst.move)}` : ""}</span>
                <span class="tag good">${bestWhiteOp ? bestWhiteOp.score_rate + "%" : (topWhiteFirst ? topWhiteFirst.score_rate + "%" : "—")}</span>
              </div>
              <div class="insight-body">
                ${topWhiteFirst ? `Your most frequent opener is <strong>1. ${esc(topWhiteFirst.move)}</strong> (${topWhiteFirst.games.toLocaleString()} games, <strong>${topWhiteFirst.score_rate}%</strong>). ` : ""}${bestWhiteOp ? `Your highest-scoring White line is <strong>${esc(bestWhiteOp.name)}</strong> at <strong>${bestWhiteOp.score_rate}%</strong> across ${bestWhiteOp.games} games.` : "Explore your full White repertoire in Openings &amp; Moves."}
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>4. Castling Edge &amp; Top Black Weapon</span>
                <span class="tag good">${bestCastle.rate}% ${bestCastle.label.split(" ")[0]}</span>
              </div>
              <div class="insight-body">
                You score <strong>${bestCastle.rate}%</strong> when castling ${bestCastle.label.toLowerCase()} (vs ${bestCastle.otherRate}% ${bestCastle.otherLabel}).${bestBlackOp ? ` As Black, your best-scoring defense is <strong>${esc(bestBlackOp.name)}</strong> (<strong>${bestBlackOp.score_rate}%</strong> in ${bestBlackOp.games} games).` : ""}
              </div>
            </div>` : `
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
                <span class="tag good">${longOv.score_rate}% Overall Score</span>
              </div>
              <div class="insight-body">
                When games reach 36+ moves, your score jumps to <strong>${longRp.score_rate}% in Rapid</strong>, <strong>${longBl.score_rate}% in Blitz</strong>, and <strong>${longOv.score_rate}% overall</strong>—far higher than your sub-35 move games (${medOv.score_rate}%).
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>3. Lethal 1. c4 English Opening as White</span>
                <span class="tag good">${c4ov ? c4ov.score_rate : "—"}% Overall</span>
              </div>
              <div class="insight-body">
                While <strong>1. d4</strong> is your workhorse (${d4ov ? d4ov.games.toLocaleString() : "—"} games, ${d4ov ? d4ov.score_rate : "—"}%), your <strong>1. c4 English</strong> scores <strong>${c4ov ? c4ov.score_rate : "—"}% overall</strong> across ${c4ov ? c4ov.games : "—"} games.
              </div>
            </div>
            <div class="insight-item">
              <div class="insight-title">
                <span>4. Strong Queenside Castling &amp; 1...c5 vs d4</span>
                <span class="tag good">${ov.castling.queenside.score_rate}% O-O-O</span>
              </div>
              <div class="insight-body">
                You score <strong>${ov.castling.queenside.score_rate}%</strong> when castling queenside (vs ${ov.castling.kingside.score_rate}% kingside). As Black against 1. d4, <strong>1...c5</strong> scores <strong>${benoniOv ? benoniOv.score_rate : "—"}% overall</strong>.
              </div>
            </div>`}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">🚨 Your Biggest Rating Leaks</h2>
            <span class="tag bad">Fix First for +100 Elo</span>
          </div>
          <div class="insight-list">
            ${isLive ? `
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>1. Your Toughest Format</span>
                <span class="tag bad">${(() => { const a = [["Rapid", rp], ["Blitz", bl], ["Bullet", bu]].filter((x) => x[1] && x[1].games > 10); if (!a.length) return "—"; const w = a.sort((p, q) => p[1].score_rate - q[1].score_rate)[0]; return w[0] + " " + w[1].score_rate + "%"; })()}</span>
              </div>
              <div class="insight-body">
                Your score by format: Rapid <strong>${rp.games ? rp.score_rate + "%" : "—"}</strong>, Blitz <strong>${bl.games ? bl.score_rate + "%" : "—"}</strong>, Bullet <strong>${bu.games ? bu.score_rate + "%" : "—"}</strong>. Focus training where your win rate is lowest.
              </div>
            </div>` : `
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>1. Middlegame Blunder Spike (Moves 11–25)</span>
                <span class="tag bad">ACPL ${sfOv.phase_acpl.middlegame}</span>
              </div>
              <div class="insight-body">
                Your ACPL jumps from Opening (${sfOv.phase_acpl.opening}) to Middlegame (<strong>${sfOv.phase_acpl.middlegame}</strong>), with a <strong>${sfOv.phase_blunder_rate.middlegame}%</strong> blunder rate per move. Top Stockfish culprits: <strong>Hung Pieces (${sfOv.motifs["Hung Piece / En Prise"] || 0})</strong>, <strong>King Safety Checks (${sfOv.motifs["King Safety / Check Tactic"] || 0})</strong>, and <strong>Allowed Forks (${sfOv.motifs["Allowed Fork / Tactical Shot"] || 0})</strong>.
              </div>
            </div>`}
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>${tiltDrop !== "—" && parseFloat(tiltDrop) > 0 ? "2. Tilt Drop After Consecutive Losses" : "2. Streak Resilience Check"}</span>
                <span class="tag ${tiltDrop !== "—" && parseFloat(tiltDrop) > 0 ? "bad" : "good"}">${tiltDrop !== "—" ? (parseFloat(tiltDrop) > 0 ? `-${tiltDrop}%` : `+${Math.abs(parseFloat(tiltDrop)).toFixed(1)}%`) : "Watch Streaks"} in ${tiltFmtLabel}</span>
              </div>
              <div class="insight-body">
                In ${tiltFmtLabel}, you score <strong>${tiltFresh ?? "—"}%</strong> in a fresh session${tilt2w != null ? ` and <strong>${tilt2w}%</strong> after 2+ wins` : ""}, vs <strong>${tilt2l ?? "—"}% after 2 losses</strong> and <strong>${tilt3l ?? "—"}% after 3+ losses</strong>. ${tiltDrop !== "—" && parseFloat(tiltDrop) > 0 ? "Stopping after 2 consecutive losses is one of the easiest Elo gains." : "Your numbers show solid composure after losses — keep tracking streak fatigue in longer sessions."}
              </div>
            </div>
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>3. Leaving Your King Uncastled (${ov.castling.none.pct}% of Games)</span>
                <span class="tag bad">${ov.castling.none.score_rate}% Score</span>
              </div>
              <div class="insight-body">
                Across ${ov.castling.none.games.toLocaleString()} games where you didn't castle, your score is <strong>${ov.castling.none.score_rate}%</strong>${bl.games >= 20 ? ` (and <strong>${bl.castling.none.score_rate}% in Blitz</strong>)` : ""}. Prioritizing king safety before launching middlegame attacks prevents quick tactical collapses.
              </div>
            </div>
            ${isLive ? `
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>4. Top Opening Leaks &amp; Clock Losses</span>
                <span class="tag warn">Actionable Fixes</span>
              </div>
              <div class="insight-body">
                Patch your lowest-scoring frequent openings: ${worstWhiteOp ? leak(worstWhiteOp.name + " (White)", worstWhiteOp) : "check White leaks in Openings"}${worstBlackOp ? `, ${leak(worstBlackOp.name + " (Black)", worstBlackOp)}` : ""}${bu.games >= 10 ? `, and <strong>Bullet flagging</strong> (${bu.time_trouble.timeout_loss_pct}% of Bullet losses are on time)` : ""}.
              </div>
            </div>` : `
            <div class="insight-item weakness">
              <div class="insight-title">
                <span>4. Specific Opening Leaks &amp; Bullet Timeouts</span>
                <span class="tag warn">Actionable Fixes</span>
              </div>
              <div class="insight-body">
                Patch these high-frequency leaks: ${leak("1. c4 vs the Agincourt Defense", agincourt)}, ${leak(worstBlackOp ? worstBlackOp.name + " as Black" : "your weakest Black defense", worstBlackOp)}, ${leak("Smith-Morra Gambit Accepted in Blitz", smithMorra)}, and <strong>Bullet flagging</strong> (${bu.time_trouble.timeout_loss_pct}% of Bullet losses are on time).
              </div>
            </div>`}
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
                <tr><td>Current / Peak Rating</td><td><strong>${rp.current_rating || "—"}</strong> / ${rp.peak_rating || "—"}</td><td><strong>${bl.current_rating || "—"}</strong> / ${bl.peak_rating || "—"}</td><td><strong>${bu.current_rating || "—"}</strong> / ${bu.peak_rating || "—"}</td></tr>
                <tr><td>Score Rate (W + ½D)</td><td><span class="tag ${scoreClass(rp.score_rate)}">${rp.games ? rp.score_rate + "%" : "—"}</span></td><td><span class="tag ${scoreClass(bl.score_rate)}">${bl.games ? bl.score_rate + "%" : "—"}</span></td><td><span class="tag ${scoreClass(bu.score_rate)}">${bu.games ? bu.score_rate + "%" : "—"}</span></td></tr>
                <tr><td>White / Black Score</td><td>${rp.games ? `${rp.color_stats.white.score_rate}% / ${rp.color_stats.black.score_rate}%` : "—"}</td><td>${bl.games ? `${bl.color_stats.white.score_rate}% / ${bl.color_stats.black.score_rate}%` : "—"}</td><td>${bu.games ? `${bu.color_stats.white.score_rate}% / ${bu.color_stats.black.score_rate}%` : "—"}</td></tr>
                <tr><td>${platformLabel()} Avg Accuracy</td><td>${rp.accuracy.avg != null ? rp.accuracy.avg + "%" : "—"}</td><td>${bl.accuracy.avg != null ? bl.accuracy.avg + "%" : "—"}</td><td>${bu.accuracy.avg != null ? bu.accuracy.avg + "%" : "—"}</td></tr>
                ${isLive ? "" : `
                <tr><td>Stockfish 19 ACPL</td><td>${stockfish.formats.rapid.acpl}</td><td>${stockfish.formats.blitz.acpl}</td><td>${stockfish.formats.bullet.acpl}</td></tr>
                <tr><td>Blunders / Game (SF19)</td><td>${stockfish.formats.rapid.blunders_per_game}</td><td>${stockfish.formats.blitz.blunders_per_game}</td><td>${stockfish.formats.bullet.blunders_per_game}</td></tr>`}
                <tr><td>Timeout % of Losses</td><td>${rp.games ? rp.time_trouble.timeout_loss_pct + "%" : "—"}</td><td>${bl.games ? bl.time_trouble.timeout_loss_pct + "%" : "—"}</td><td><span class="tag ${bu.time_trouble.timeout_loss_pct > 12 ? "bad" : "info"}">${bu.games ? bu.time_trouble.timeout_loss_pct + "%" : "—"}</span></td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">${isLive ? "✨ Interactive Puzzles &amp; Engine Audit" : "Stockfish 19 Mistake Motifs"}</h2>
            <button class="btn primary" id="btn-go-trainer">${isLive ? "Try Your Brilliance Shots →" : `Practice ${stockfish.puzzles.length} Puzzles →`}</button>
          </div>
          ${isLive ? `
            <div class="feedback-box info" style="margin-bottom:10px">
              <strong>Live Browser Mode:</strong> All archive stats, openings, tilt curves, activity heatmaps, Rivals, Chess DNA, Career Wrapped, and Ghost Bots are computed live in your browser.<br/>
              Deep Stockfish 19 blunder motifs run locally via Python — in the meantime, test yourself on your own checkmate finishes in <strong>✨ Find Brilliance</strong>!
            </div>
          ` : `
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
          `}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">${roadTitle}</h2>
          <div style="display:flex;gap:8px;align-items:center">
            <span class="tag info">Built from your data</span>
            <button class="btn primary" id="btn-go-playbook">Open Full 12-Rule Playbook →</button>
          </div>
        </div>
        <div class="grid-2">
          <div class="insight-item action">
            <div class="insight-title"><span>Week 1: The "Blunder-Check" Middlegame Habit</span><span class="tag warn">Moves 11–25</span></div>
            <div class="insight-body">Before every middlegame move, run a 3-second checklist: <em>Checks, Captures, Undefended Pieces</em>. ${isLive ? "Then sharpen finishing with your <strong>Find Your Brilliance</strong> mate puzzles." : "Do 15 puzzles/day in the <strong>Tactics &amp; Blunder Lab</strong> filtered to <em>Hung Piece</em> and <em>Allowed Fork</em>."}</div>
          </div>
          <div class="insight-item action">
            <div class="insight-title"><span>Week 2: Enforce the 2-Loss Tilt Stop Rule</span><span class="tag warn">+60–80 Elo</span></div>
            <div class="insight-body">Your data tracks how streaks affect you (${tiltFresh ?? "—"}% fresh → ${tilt3l ?? "—"}% after 3+ losses in ${tiltFmtLabel}). Hard rule: after 2 consecutive losses, stop rated games and review the 2 losses or solve 5 puzzles instead.</div>
          </div>
          <div class="insight-item action">
            <div class="insight-title"><span>Week 3: Patch Your Biggest Opening Leaks</span><span class="tag warn">Repertoire</span></div>
            <div class="insight-body">${isLive
              ? `1) Fix your toughest White line${worstWhiteOp ? `: <strong>${esc(worstWhiteOp.name)}</strong> (${worstWhiteOp.score_rate}%)` : ""}; 2) Patch your toughest Black line${worstBlackOp ? `: <strong>${esc(worstBlackOp.name)}</strong> (${worstBlackOp.score_rate}%)` : ""}; 3) Lean harder into your highest-scoring openings in <strong>Openings &amp; Moves</strong>.`
              : `1) Shore up your weakest White line, <strong>${worstWhiteOp ? esc(worstWhiteOp.name) : "your lowest-scoring opening"}</strong>; 2) Patch your toughest Black defense, <strong>${worstBlackOp ? esc(worstBlackOp.name) : "your weakest reply"}</strong>; 3) Lean into your best structures — <strong>${bestWhiteOp ? esc(bestWhiteOp.name) : "your top White line"}</strong> as White and <strong>${bestBlackOp ? esc(bestBlackOp.name) : "your top Black line"}</strong> as Black.`}</div>
          </div>
          <div class="insight-item action">
            <div class="insight-title"><span>Week 4: Endgame Conversion Precision</span><span class="tag warn">${longOv.score_rate}% overall (36+m)</span></div>
            <div class="insight-body">In 36+ move endgames you score <strong>${longOv.score_rate}% overall</strong>${rp.games >= 10 ? ` (${longRp.score_rate}% Rapid)` : ""}${bl.games >= 10 ? ` (${longBl.score_rate}% Blitz)` : ""}${isLive ? "" : `, yet Stockfish flags <strong>${sfOv.motifs["Endgame Conversion Error"] || 0} endgame conversion errors</strong> (${sfOv.phase_acpl.endgame} overall endgame ACPL: ${sfR.phase_acpl.endgame} Rapid, ${sfB.phase_acpl.endgame} Blitz)`}. Drill rook-endgame activity and passed-pawn calculation to convert winning positions cleanly.</div>
          </div>
        </div>
      </div>

      ${activity ? buildHeatmapCard(overviewState.heatFmt) : ""}
    `;

    const dismissWelcome = () => {
      overviewState.welcomeDismissed = true;
      try { safeStore.setItem("cc_welcome_dismissed", "1"); } catch (e) { /* ignore */ }
      const wb = document.getElementById("welcome-banner");
      if (wb) wb.remove();
    };
    const wbClose = document.getElementById("welcome-close-x");
    if (wbClose) wbClose.addEventListener("click", dismissWelcome);
    const wbDismiss = document.getElementById("welcome-dismiss");
    if (wbDismiss) wbDismiss.addEventListener("click", dismissWelcome);
    const wbTry = document.getElementById("welcome-try-user");
    if (wbTry) {
      wbTry.addEventListener("click", () => {
        const inp = document.getElementById("ps-username");
        if (inp) {
          window.scrollTo({ top: 0, behavior: "smooth" });
          inp.focus();
          inp.select();
          inp.classList.add("pulse");
          setTimeout(() => inp.classList.remove("pulse"), 1800);
        }
      });
    }

    root.querySelectorAll("[data-jump]").forEach((el) => {
      el.addEventListener("click", () => navigate(el.dataset.jump));
    });
    document.getElementById("btn-go-trainer").addEventListener("click", () => navigate(isLive ? "brilliance" : "trainer"));
    const pbBtn = document.getElementById("btn-go-playbook");
    if (pbBtn) pbBtn.addEventListener("click", () => navigate("playbook"));
    const printBtn = document.getElementById("btn-print");
    if (printBtn) printBtn.addEventListener("click", () => window.print());
    const chesscomLink = document.getElementById("page-root").querySelector(".pill-link");
    if (chesscomLink && !navigator.onLine) chesscomLink.addEventListener("click", (e) => e.preventDefault());
    if (activity) wireHeatmap();
  }

  /* ==================== 2. FORMAT ANALYSIS PAGES (RAPID / BLITZ / BULLET) ==================== */
  function renderFormatPage(fmt) {
    const f = full.formats[fmt];
    const sf = stockfish.formats[fmt];
    const label = fmt[0].toUpperCase() + fmt.slice(1);
    const icon = fmt === "rapid" ? "⏱️" : fmt === "blitz" ? "⚡" : "🚀";
    const chartColor = fmt === "rapid" ? "#6db36b" : fmt === "blitz" ? "#d4a853" : "#7aa8bf";
    if (!f || !f.games) {
      root.innerHTML = `<div class="page-header"><div><h1 class="page-title">${icon} ${label} Deep-Dive Analysis</h1><p class="page-subtitle">No standard ${label} games found for <strong>@${esc(full.username)}</strong> in the loaded timeframe. Try switching the timeframe to <em>All Time</em> above.</p></div></div>`;
      return;
    }

    const motifs = Object.entries(sf.motifs).slice(0, 8);
    const maxMotif = Math.max(...motifs.map((m) => m[1]), 1);

    const lossTotal = Math.max(f.losses, 1);
    const winTotal = Math.max(f.wins, 1);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icon} ${label} Deep-Dive Analysis</h1>
          <p class="page-subtitle">
            All <strong>${f.games.toLocaleString()}</strong> ${label} games for <strong>@${esc(full.username)}</strong>${stockfish.browser_mode ? " (analyzed live in your browser)" : ` + Stockfish 19 audit of your ${sf.games_analyzed} most recent ${label} games`}.
          </p>
        </div>
        <button class="btn primary" id="btn-fmt-puzzles">${stockfish.browser_mode ? "✨ Find Brilliance →" : `Practice ${label} Mistakes (${stockfish.puzzles.filter(p => p.tc === fmt).length}) →`}</button>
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
        ${stockfish.browser_mode ? `
        <div class="kpi-card">
          <div class="kpi-label">Avg Game Length</div>
          <div class="kpi-value">${f.avg_moves.all}m</div>
          <div class="kpi-sub">Wins: ${f.avg_moves.win}m • Losses: ${f.avg_moves.loss}m</div>
        </div>` : `
        <div class="kpi-card">
          <div class="kpi-label">Stockfish 19 ACPL</div>
          <div class="kpi-value">${sf.acpl}</div>
          <div class="kpi-sub">${sf.blunders_per_game} blunders • ${sf.mistakes_per_game} mistakes / game</div>
        </div>`}
        <div class="kpi-card">
          <div class="kpi-label">${platformLabel()} Accuracy</div>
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

      ${stockfish.browser_mode ? "" : `<div class="grid-2">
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
      </div>`}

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

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">🧭 Top Coaching Rules for ${label}</h2>
          <button class="btn" id="btn-fmt-playbook">All 12 Playbook Rules →</button>
        </div>
        <div class="grid-2">
          ${buildPlaybookRules().filter((r) => r.formats.includes(fmt)).slice(0, 4).map((r) => `
            <div class="insight-item action">
              <div class="insight-title">
                <span>${esc(r.title)}</span>
                <span class="tag ${r.badgeType}">${esc(r.impact)}</span>
              </div>
              <div class="insight-body">${r.proof} <strong style="color:var(--text)">Hard rule:</strong> ${esc(r.hardRule)}</div>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    ChessUI.renderRatingChart(document.getElementById("rating-chart-box"), f.rating_history, chartColor);
    document.getElementById("btn-fmt-puzzles").addEventListener("click", () => {
      if (stockfish.browser_mode) { navigate("brilliance"); return; }
      trainerState.fmt = fmt;
      trainerState.motif = "all";
      trainerState.phase = "all";
      trainerState.currentIdx = 0;
      resetPuzzleInteraction();
      navigate("trainer");
    });
    const fpBtn = document.getElementById("btn-fmt-playbook");
    if (fpBtn) fpBtn.addEventListener("click", () => { playbookState.fmt = fmt; playbookState.cat = "all"; navigate("playbook"); });
  }

  /* ==================== 2B. COACH'S PLAYBOOK (12 DATA-BACKED RULES) ==================== */
  function buildPlaybookRules() {
    const ov = full.formats.overall;
    const rp = full.formats.rapid;
    const bl = full.formats.blitz;
    const bu = full.formats.bullet;
    const sfOv = stockfish.formats.overall;
    const sfR = stockfish.formats.rapid;
    const sfB = stockfish.formats.blitz;
    const sfU = stockfish.formats.bullet;

    const findDiff = (f, sub) => (f.opponent_diff || []).find((x) => x.bucket.includes(sub)) || { games: 0, score_rate: 0 };
    const findTod = (f, sub) => (f.time_of_day || []).find((x) => x.window.includes(sub)) || { games: 0, score_rate: 0 };
    const findTilt = (f, sub) => (f.tilt || []).find((x) => x.state.toLowerCase().includes(sub)) || { games: 0, score_rate: 0 };
    const findLine = (f, key, mv) => (f.usual_moves[key] || []).find((x) => x.move === mv) || null;
    const findOp = (f, col, sub) => {
      const o = f.openings[col];
      return [...(o.best || []), ...(o.worst || []), ...(o.most_played || [])].find((x) => x.name.toLowerCase().includes(sub)) || null;
    };

    const hiRp = findDiff(rp, "+26");
    const hiBl = findDiff(bl, "+26");
    const hiBu = findDiff(bu, "+26");
    const fmtByVol = [["rapid", rp], ["blitz", bl], ["bullet", bu]].sort((a, b) => (b[1].games || 0) - (a[1].games || 0));
    const bestFmtKey = fmtByVol[0][0];
    const bestFmt = full.formats[bestFmtKey];
    const bestFmtLbl = bestFmtKey[0].toUpperCase() + bestFmtKey.slice(1);
    const altFmtKey = fmtByVol[1] && fmtByVol[1][1] && fmtByVol[1][1].games >= 20 ? fmtByVol[1][0] : null;
    const altFmt = altFmtKey ? full.formats[altFmtKey] : null;
    const altFmtLbl = altFmtKey ? (altFmtKey[0].toUpperCase() + altFmtKey.slice(1)) : "";
    const clockFmtKey = rp.games >= bl.games ? "rapid" : "blitz";
    const clockFmt = full.formats[clockFmtKey];
    const clockFmtLbl = clockFmtKey[0].toUpperCase() + clockFmtKey.slice(1);
    const loPrimary = findDiff(bestFmt, "-100 to -26");
    const todSorted = (bestFmt.time_of_day || []).filter((x) => x.games >= 15).slice().sort((a, b) => b.score_rate - a.score_rate);
    const todBest = todSorted[0] || findTod(bestFmt, "Morning");
    const todWorst = todSorted[todSorted.length - 1] || findTod(bestFmt, "Late Night");
    const altTodSorted = altFmt ? (altFmt.time_of_day || []).filter((x) => x.games >= 15).slice().sort((a, b) => b.score_rate - a.score_rate) : [];
    const altTodBest = altTodSorted[0] || null;
    const freshF = findTilt(bestFmt, "fresh");
    const twoLF = findTilt(bestFmt, "after 2 losses");
    const threeLF = findTilt(bestFmt, "3+ losses");
    const tiltDelta = +(freshF.score_rate - threeLF.score_rate).toFixed(1);
    const tiltDrops = tiltDelta > 2 && threeLF.games >= 10;
    const castleSide = (f) => f.castling.kingside.score_rate >= f.castling.queenside.score_rate
      ? { lbl: "O-O", rate: f.castling.kingside.score_rate }
      : { lbl: "O-O-O", rate: f.castling.queenside.score_rate };
    const castleSideRp = castleSide(rp);
    const castleSideBl = castleSide(bl);
    const castleSideBu = castleSide(bu);
    const c4Rp = findLine(rp, "white_first", "c4");
    const d4Rp = findLine(rp, "white_first", "d4");
    const qgdW = findLine(rp, "white_lines", "1. d4 d5 2. c4 e6");
    const nimzoW = findLine(rp, "white_lines", "1. d4 Nf6 2. c4 e6");
    const d5Rp = findLine(rp, "black_vs_d4", "d5");
    const c5Rp = findLine(rp, "black_vs_d4", "c5");
    const slavBl = findLine(bl, "black_lines", "1. d4 d5 2. c4 c6");
    const agincourt = findOp(ov, "white", "agincourt");
    const morraBl = findOp(bl, "black", "smith morra gambit accepted");
    const longRp = rp.length_buckets["Long / Endgame (36+ moves)"] || { score_rate: 0 };
    const longBl = bl.length_buckets["Long / Endgame (36+ moves)"] || { score_rate: 0 };
    const longOv = ov.length_buckets["Long / Endgame (36+ moves)"] || { score_rate: 0 };
    const isLive = !!stockfish.browser_mode;
    const liveBestW = (ov.openings.white.best || [])[0] || null;
    const liveWorstW = (ov.openings.white.worst || [])[0] || null;
    const liveBestB = (ov.openings.black.best || [])[0] || null;
    const liveWorstB = (ov.openings.black.worst || [])[0] || null;
    const liveTopW1 = (ov.usual_moves.white_first || [])[0] || null;
    const puzzleAction = (label, setupFn) => isLive
      ? { label: "Open Tactics Lab →", go: () => navigate("trainer") }
      : { label, go: setupFn };

    return [
      {
        id: "zen-mode-higher",
        cat: "mindset",
        catLabel: "Mindset & Habits",
        formats: ["rapid", "blitz", "bullet"],
        title: "1. Turn On Zen Mode vs. Higher-Rated Opponents",
        impact: [hiRp, hiBl, hiBu].some((x) => x.games >= 10 && x.score_rate < 40) ? "+70–100 Elo" : "+20–40 Elo",
        badgeType: [hiRp, hiBl, hiBu].some((x) => x.games >= 10 && x.score_rate < 40) ? "bad" : "warn",
        proof: `Against opponents rated +26 to +100 Elo higher, your score is ${[
          rp.games >= 10 ? `<strong>${hiRp.score_rate}% in Rapid</strong> (${hiRp.games}g)` : "",
          bl.games >= 10 ? `<strong>${hiBl.score_rate}% in Blitz</strong> (${hiBl.games}g)` : "",
          bu.games >= 10 ? `<strong>${hiBu.score_rate}% in Bullet</strong> (${hiBu.games}g)` : "",
        ].filter(Boolean).join(", ")}—compared to ${loPrimary.score_rate}% vs slightly lower-rated ${bestFmtLbl} players.`,
        hardRule: `Hide opponent ratings (Zen / Focus mode) on ${platformLabel()} so you play the board instead of playing passively against a +50 badge.`,
        action: null,
      },
      {
        id: "tilt-stop-2",
        cat: "mindset",
        catLabel: "Mindset & Habits",
        formats: ["rapid", "blitz", "bullet"],
        title: tiltDrops ? "2. Enforce the 2-Loss Tilt Stop Rule" : "2. Keep Your Loss-Streak Composure (With a Fatigue Cap)",
        impact: tiltDrops ? `-${tiltDelta}% Drop` : `${threeLF.score_rate}% after 3+L`,
        badgeType: tiltDrops ? "warn" : "good",
        proof: `In ${bestFmtLbl}, you score <strong>${freshF.score_rate}%</strong> fresh, vs <strong>${twoLF.score_rate}% after 2 losses</strong> (${twoLF.games} games) and <strong>${threeLF.score_rate}% after 3+ losses</strong> (${threeLF.games} games).${tiltDrops ? " Watch the same streak drop in longer sessions." : " You actually hold steady after losses — still guard against marathon fatigue."}`,
        hardRule: tiltDrops
          ? "After 2 consecutive losses in any format, stop rated games immediately—review those 2 losses or solve 5 puzzles before queuing again."
          : "Even with strong bounce-back stats, take a quick 5-minute reset after any 2–3 loss stretch to keep decision quality sharp.",
        action: puzzleAction("Open Tactics Lab →", () => navigate("trainer")),
      },
      {
        id: "rapid-use-clock",
        cat: "tactics",
        catLabel: "Middlegame & Tactics",
        formats: [clockFmtKey],
        title: clockFmt.time_trouble.low_time_pct >= 25
          ? `3. Manage Your ${clockFmtLbl} Clock to Avoid Time Scramble`
          : `3. Slow Down in ${clockFmtLbl}—Use Your Clock on Critical Moves`,
        impact: clockFmt.time_trouble.low_time_pct >= 25 ? `${clockFmt.time_trouble.low_time_pct}% Low-Time` : "+50–70 Elo",
        badgeType: clockFmt.time_trouble.low_time_pct >= 25 ? "warn" : "bad",
        proof: `<strong>${clockFmt.time_trouble.low_time_pct}%</strong> of your ${clockFmt.games.toLocaleString()} ${clockFmtLbl} games dip under 15 seconds (${clockFmt.time_trouble.timeout_loss_pct}% timeout losses)${isLive ? "." : `, and your middlegame ACPL is <strong>${sfR.phase_acpl.middlegame} in Rapid</strong> vs <strong>${sfB.phase_acpl.middlegame} in Blitz</strong>.`}`,
        hardRule: clockFmt.time_trouble.low_time_pct >= 25
          ? `Simplify or play solid moves earlier in ${clockFmtLbl} so you don't enter complex endgames under 15 seconds.`
          : `Don't leave minutes on the clock while making impulsive oversights. Between moves 11 and 25 in ${clockFmtLbl}, invest extra time on every tactical turning point.`,
        action: puzzleAction(`Drill ${clockFmtLbl} Blunders →`, () => { trainerState.fmt = clockFmtKey; trainerState.motif = "all"; trainerState.phase = "middlegame"; trainerState.currentIdx = 0; resetPuzzleInteraction(); navigate("trainer"); }),
      },
      {
        id: "middlegame-3sec",
        cat: "tactics",
        catLabel: "Middlegame & Tactics",
        formats: ["rapid", "blitz", "bullet"],
        title: "4. Run the 3-Second Blunder Scan (Moves 11–25)",
        impact: isLive ? "Fewer middlegame slips" : `ACPL ${sfOv.phase_acpl.middlegame} → 65`,
        badgeType: "bad",
        proof: isLive ? `The middlegame (moves 11–25) is where most decisive games turn — slow down on your first unforced move each game and scan for loose pieces and forks before committing.` : `Your ACPL jumps 2.5× from Opening (<strong>${sfOv.phase_acpl.opening}</strong>) to Middlegame (<strong>${sfOv.phase_acpl.middlegame}</strong>), driven by <strong>${sfOv.motifs["Hung Piece / En Prise"] || 0} Hung Pieces</strong> and <strong>${sfOv.motifs["Allowed Fork / Tactical Shot"] || 0} Allowed Forks</strong> across ${sfOv.games_analyzed} analyzed games.`,
        hardRule: "Before clicking any middlegame move, scan 3 things in 3 seconds: (1) checks against your king, (2) undefended pieces your opponent can take, (3) knight/queen fork squares.",
        action: puzzleAction("Practice Hung Pieces →", () => { trainerState.fmt = "all"; trainerState.motif = "Hung Piece / En Prise"; trainerState.phase = "all"; trainerState.currentIdx = 0; resetPuzzleInteraction(); navigate("trainer"); }),
      },
      {
        id: "time-of-day",
        cat: "mindset",
        catLabel: "Mindset & Habits",
        formats: ["rapid", "blitz", "bullet"],
        title: `5. Play Rated Games in Your Peak Window (${todBest.window.split(" (")[0]})`,
        impact: todBest.score_rate - todWorst.score_rate > 3 ? `+${(todBest.score_rate - todWorst.score_rate).toFixed(1)}% Edge` : "+30–40 Elo",
        badgeType: "warn",
        proof: `In ${bestFmtLbl}, <strong>${esc(todBest.window)}</strong> is your strongest window at <strong>${todBest.score_rate}%</strong> (${todBest.games} games) vs <strong>${esc(todWorst.window)}</strong> at <strong>${todWorst.score_rate}%</strong> (${todWorst.games} games).${altTodBest ? ` In ${altFmtLbl}, <strong>${esc(altTodBest.window.split(" (")[0])}</strong> leads at <strong>${altTodBest.score_rate}%</strong>.` : ""} Check the Activity Heatmap on Overview for your exact best hours.`,
        hardRule: "Use off-peak hours for tactics, opening review, or unrated warm-ups; save rated sessions for your highest-scoring windows.",
        action: null,
      },
      {
        id: "castle-by-10",
        cat: "tactics",
        catLabel: "Middlegame & Tactics",
        formats: bu.games >= 20 ? ["rapid", "blitz", "bullet"] : ["rapid", "blitz"],
        title: "6. Castle Before Launching Any Middlegame Attack",
        impact: "+5–7% Score",
        badgeType: "warn",
        proof: `You skip castling in ${[
          rp.games >= 10 ? `<strong>${rp.castling.none.pct}% of Rapid</strong> (${rp.castling.none.score_rate}% vs ${castleSideRp.rate}% ${castleSideRp.lbl})` : "",
          bl.games >= 10 ? `<strong>${bl.castling.none.pct}% of Blitz</strong> (${bl.castling.none.score_rate}% vs ${castleSideBl.rate}% ${castleSideBl.lbl})` : "",
          bu.games >= 20 ? `<strong>${bu.castling.none.pct}% of Bullet</strong> (${bu.castling.none.score_rate}% vs ${castleSideBu.rate}% ${castleSideBu.lbl})` : "",
        ].filter(Boolean).join(", ")}${isLive ? "." : `, fueling <strong>${sfOv.motifs["King Safety / Check Tactic"] || 0} King Safety blunders</strong>.`}`,
        hardRule: "Unless queens are already off the board, treat castling by move 10 as mandatory before starting any pawn storm or flank attack.",
        action: puzzleAction("Practice King Safety →", () => { trainerState.fmt = "all"; trainerState.motif = "King Safety / Check Tactic"; trainerState.phase = "all"; trainerState.currentIdx = 0; resetPuzzleInteraction(); navigate("trainer"); }),
      },
      /* overall, not rapid-only */ true ? {
        id: "weaponize-white",
        cat: "openings",
        catLabel: "Openings",
        formats: ["rapid", "blitz"],
        title: `7. Lean Into Your Best White Weapon${liveBestW ? `: ${liveBestW.name}` : ""}`,
        impact: liveBestW ? `${liveBestW.score_rate}% Score` : "White Repertoire",
        badgeType: "good",
        proof: `${liveTopW1 ? `Your main opener is <strong>1. ${esc(liveTopW1.move)}</strong> (${liveTopW1.games} games, ${liveTopW1.score_rate}%). ` : ""}${liveBestW ? `Your highest-scoring White opening is <strong>${esc(liveBestW.name)}</strong> at <strong>${liveBestW.score_rate}%</strong> across ${liveBestW.games} games.` : "Review your best White lines in Openings &amp; Moves."}`,
        hardRule: "Steer more of your White games into your top-scoring structures instead of improvising unfamiliar sidelines.",
        action: { label: "Inspect White Openings →", go: () => { openingsState.fmt = "overall"; openingsState.color = "white"; openingsState.mode = "best"; navigate("openings"); } },
      } : {
        id: "weaponize-c4",
        cat: "openings",
        catLabel: "Openings",
        formats: ["rapid", "blitz"],
        title: "7. Make 1. c4 English Your Primary Rapid Weapon (+ Fix Agincourt)",
        impact: `${c4Rp ? c4Rp.score_rate : 59}% Rapid`,
        badgeType: "good",
        proof: `Your <strong>1. c4</strong> scores <strong>${c4Rp ? c4Rp.score_rate : 59}% in Rapid</strong> (${c4Rp ? c4Rp.games : 239} games), outperforming 1. d4 (${d4Rp ? d4Rp.score_rate : 53.7}%). The one leak is <strong>1. c4 e6 (Agincourt)</strong> at ${agincourt ? agincourt.score_rate : 31.7}% (${agincourt ? agincourt.games : 60} games).`,
        hardRule: "Play 1. c4 more often in Rapid—and whenever Black plays 1...e6, transpose with 2. d4 d5 3. Nc3 into your Queen's Gambit Declined, where you score " + (qgdW ? qgdW.score_rate : 63.8) + "%!",
        action: { label: "Inspect White Openings →", go: () => { openingsState.fmt = "rapid"; openingsState.color = "white"; openingsState.mode = "best"; navigate("openings"); } },
      },
      /* overall, not rapid-only */ true ? {
        id: "fix-white-leak",
        cat: "openings",
        catLabel: "Openings",
        formats: ["rapid", "blitz"],
        title: `8. Plug Your Biggest White Leak${liveWorstW ? `: ${liveWorstW.name}` : ""}`,
        impact: liveWorstW ? `${liveWorstW.score_rate}% → 55%+` : "White Leak",
        badgeType: "bad",
        proof: liveWorstW ? `As White, <strong>${esc(liveWorstW.name)}</strong> is your biggest leak at just <strong>${liveWorstW.score_rate}%</strong> across ${liveWorstW.games} games.` : "Check your lowest-scoring White lines in Openings &amp; Moves.",
        hardRule: "Pick one clean 6-move setup against this defense and drill it so you stop dropping the initiative out of the opening.",
        action: { label: "Open White Leaks →", go: () => { openingsState.fmt = "overall"; openingsState.color = "white"; openingsState.mode = "worst"; navigate("openings"); } },
      } : {
        id: "fix-nimzo-white",
        cat: "openings",
        catLabel: "Openings",
        formats: ["rapid"],
        title: "8. Plug the 1. d4 Nf6 2. c4 e6 Hole as White",
        impact: `${nimzoW ? nimzoW.score_rate : 42.7}% → 55%+`,
        badgeType: "bad",
        proof: `In Rapid, you crush 1. d4 d5 2. c4 e6 at <strong>${qgdW ? qgdW.score_rate : 63.8}%</strong>, but against <strong>1. d4 Nf6 2. c4 e6</strong> your score drops to <strong>${nimzoW ? nimzoW.score_rate : 42.7}%</strong> across ${nimzoW ? nimzoW.games : 75} games.`,
        hardRule: "Pick one clean anti-Nimzo move order (3. Nf3 to sidestep ...Bb4, or 3. Nc3 Bb4 4. Qc2) and memorize the first 6 moves so you stop drifting into passive middlegames.",
        action: { label: "Open White Leaks →", go: () => { openingsState.fmt = "rapid"; openingsState.color = "white"; openingsState.mode = "worst"; navigate("openings"); } },
      },
      /* overall, not rapid-only */ true ? {
        id: "weaponize-black",
        cat: "openings",
        catLabel: "Openings",
        formats: ["rapid", "blitz"],
        title: `9. Trust Your Best Black Defense${liveBestB ? `: ${liveBestB.name}` : ""}`,
        impact: liveBestB ? `${liveBestB.score_rate}% Score` : "Black Repertoire",
        badgeType: "good",
        proof: liveBestB ? `As Black, <strong>${esc(liveBestB.name)}</strong> is your top-scoring defense at <strong>${liveBestB.score_rate}%</strong> across ${liveBestB.games} games.` : "Review your highest-scoring Black defenses in Openings &amp; Moves.",
        hardRule: "Stick to active defenses where you already understand the middlegame plans and pawn breaks.",
        action: { label: "Inspect Black Openings →", go: () => { openingsState.fmt = "overall"; openingsState.color = "black"; openingsState.mode = "best"; navigate("openings"); } },
      } : {
        id: "active-vs-d4",
        cat: "openings",
        catLabel: "Openings",
        formats: ["rapid", "blitz"],
        title: "9. Choose Active 1...c5 / Slav 2...c6 vs. 1. d4 Instead of Passive 1...d5",
        impact: "+15% Rapid",
        badgeType: "good",
        proof: `As Black vs 1. d4 in Rapid, <strong>1...d5</strong> scores <strong>${d5Rp ? d5Rp.score_rate : 47.7}%</strong> (${d5Rp ? d5Rp.games : 222} games), while <strong>1...c5 (Benoni)</strong> hits <strong>${c5Rp ? c5Rp.score_rate : 69.4}%</strong>—and in Blitz, the Slav (1. d4 d5 2. c4 c6) scores <strong>${slavBl ? slavBl.score_rate : 63.3}%</strong>!`,
        hardRule: "Favor active counterplay against 1. d4 (Benoni 1...c5 in Rapid or Slav 2...c6 in Blitz) where your tactical instincts and endgame grinding shine.",
        action: { label: "Inspect Black vs d4 →", go: () => { openingsState.fmt = "rapid"; openingsState.color = "black"; openingsState.mode = "most_played"; navigate("openings"); } },
      },
      /* overall, not rapid-only */ true ? {
        id: "fix-black-leak",
        cat: "openings",
        catLabel: "Openings",
        formats: ["blitz", "bullet", "rapid"],
        title: `10. Patch Your Toughest Black Leak${liveWorstB ? `: ${liveWorstB.name}` : ""}`,
        impact: liveWorstB ? `${liveWorstB.score_rate}% → 50%+` : "Black Leak",
        badgeType: "bad",
        proof: liveWorstB ? `As Black, <strong>${esc(liveWorstB.name)}</strong> is your lowest-scoring frequent defense at <strong>${liveWorstB.score_rate}%</strong> across ${liveWorstB.games} games.` : "Review your lowest-scoring Black lines in Openings &amp; Moves.",
        hardRule: "Prepare one solid, easy-to-play counter against this line so you don't get crushed under clock pressure.",
        action: { label: "Open Black Leaks →", go: () => { openingsState.fmt = "overall"; openingsState.color = "black"; openingsState.mode = "worst"; navigate("openings"); } },
      } : {
        id: "decline-morra",
        cat: "openings",
        catLabel: "Openings",
        formats: ["blitz", "bullet"],
        title: "10. Stop Accepting the Smith-Morra Gambit in Blitz",
        impact: `${morraBl ? morraBl.score_rate : 35.3}% → 52%+`,
        badgeType: "bad",
        proof: `In Blitz, accepting the Smith-Morra (1. e4 c5 2. d4 cxd4 3. c3 dxc3) leaves you at just <strong>${morraBl ? morraBl.score_rate : 35.3}%</strong> across ${morraBl ? morraBl.games : 34} games—giving White easy development under clock pressure.`,
        hardRule: "Whenever you see 3. c3 against your Sicilian, instantly play 3...Nf6 (declining into a safe Alapin structure) instead of taking on c3.",
        action: { label: "Open Blitz Black Leaks →", go: () => { openingsState.fmt = "blitz"; openingsState.color = "black"; openingsState.mode = "worst"; navigate("openings"); } },
      },
      {
        id: "drag-to-endgame",
        cat: "endgame",
        catLabel: "Clock & Endgame",
        formats: ["rapid", "blitz"],
        title: "11. Drag Tough Games Past Move 35—Then Convert Cleanly",
        impact: `${longOv.score_rate}% Overall`,
        badgeType: "good",
        proof: `In ${bestFmtLbl}, your wins average <strong>${bestFmt.avg_moves.win} moves</strong> vs losses at <strong>${bestFmt.avg_moves.loss} moves</strong>; games reaching 36+ moves score <strong>${longOv.score_rate}% overall</strong>${rp.games >= 10 ? ` (${longRp.score_rate}% Rapid)` : ""}${bl.games >= 10 ? ` (${longBl.score_rate}% Blitz)` : ""}${isLive ? "." : `—yet Stockfish still catches <strong>${sfOv.motifs["Endgame Conversion Error"] || 0} endgame conversion errors</strong>.`}`,
        hardRule: "When under pressure, trade into an endgame instead of gambling on a dubious attack; then prioritize rook activity and passed-pawn races to convert cleanly.",
        action: puzzleAction("Drill Endgame Errors →", () => { trainerState.fmt = "all"; trainerState.motif = "Endgame Conversion Error"; trainerState.phase = "all"; trainerState.currentIdx = 0; resetPuzzleInteraction(); navigate("trainer"); }),
      },
      {
        id: "bullet-discipline",
        cat: "endgame",
        catLabel: "Clock & Endgame",
        formats: ["bullet"],
        title: "12. Bullet Discipline: Keep the Queen Home & Cut Flagging",
        impact: `-${bu.time_trouble.timeout_loss_pct}% Timeouts`,
        badgeType: "warn",
        proof: `In Bullet, you win <strong>${bu.time_trouble.timeout_win_pct}%</strong> of victories on time, but still lose <strong>${bu.time_trouble.timeout_loss_pct}%</strong> on time. Moving your queen in moves 1–6 changes Bullet win rate from ${bu.early_queen.no_win_rate}% to <strong>${bu.early_queen.yes_win_rate}%</strong>${isLive ? "." : ` (middlegame ACPL ${sfU.phase_acpl.middlegame}).`}`,
        hardRule: "In Bullet, avoid early queen sorties (moves 1–6), pre-move obvious recaptures and castling, and simplify immediately whenever you're up material + clock.",
        action: puzzleAction("Drill Bullet Blunders →", () => { trainerState.fmt = "bullet"; trainerState.motif = "all"; trainerState.phase = "all"; trainerState.currentIdx = 0; resetPuzzleInteraction(); navigate("trainer"); }),
      },
    ];
  }

  /* ==================== RATING-AWARE COACH (band model, study plan, patterns, decision quality) ==================== */
  const COACH_BANDS = [
    { key: "blunderproof", lo: 0, hi: 1000, label: "Blunderproof", icon: "🛡️",
      focus: "Stop hanging pieces", catOrder: ["tactics", "mindset", "openings", "endgame"],
      advices: ["Blunder-check every move: is anything of mine hanging, and are there checks or mate threats?", "Castle early and finish developing before you attack.", "Solve mate-in-1 and mate-in-2 daily, and punish the blunders you get given."],
      split: { "Tactics & blunder-check": 40, "Play + review": 40, "Basic mates": 20 } },
    { key: "tactician", lo: 1000, hi: 1400, label: "Tactician", icon: "⚔️",
      focus: "Two-move tactics & forcing moves", catOrder: ["tactics", "openings", "mindset", "endgame"],
      advices: ["Before each move, scan forcing moves first: checks, captures, threats.", "Drill forks, pins, skewers and discovered attacks every day.", "Learn king-and-pawn basics (opposition, the square); keep openings to about 8 moves."],
      split: { "Tactics": 40, "Play + review": 40, "K+P endgames": 20 } },
    { key: "strategist", lo: 1400, hi: 1800, label: "Strategist", icon: "🧩",
      focus: "Positional blind spots", catOrder: ["openings", "tactics", "endgame", "mindset"],
      advices: ["In quiet positions, list candidate moves and compare plans before committing.", "Study weak squares, open files and piece activity; settle one real repertoire.", "Train calculation: picture the full line in your head before you play it."],
      split: { "Calculation": 30, "Play + review": 35, "Endgames": 20, "Openings": 15 } },
    { key: "calculator", lo: 1800, hi: 2100, label: "Calculator", icon: "🎯",
      focus: "Calculation & rook endgames", catOrder: ["endgame", "tactics", "openings", "mindset"],
      advices: ["Calculate concretely — full lines in your head, then verify.", "Rook endgames are your highest-ROI study: Lucena, Philidor, keep the rook active.", "Add prophylaxis — ask what your opponent wants — and deepen your repertoire."],
      split: { "Calculation": 30, "Play + review": 35, "Rook endgames": 20, "Openings": 15 } },
    { key: "preparer", lo: 2100, hi: 9999, label: "Preparer", icon: "👑",
      focus: "Prep & endgame theory", catOrder: ["openings", "endgame", "tactics", "mindset"],
      advices: ["Scout your frequent opponents and prepare lines that dodge their prep.", "Know which endgames are winning or drawing cold, and steer toward them.", "Keep sharpening calculation and the technique to convert small edges."],
      split: { "Prep & openings": 30, "Play + review": 30, "Endgames": 25, "Calculation": 15 } },
  ];
  function coachBand() {
    const fmts = [["rapid", full.formats.rapid], ["blitz", full.formats.blitz], ["bullet", full.formats.bullet]]
      .filter(([, f]) => f && f.games).sort((a, b) => (b[1].games || 0) - (a[1].games || 0));
    const primary = fmts[0] || ["blitz", full.formats.blitz];
    const r = primary[1].current_rating || primary[1].peak_rating || 1200;
    let idx = COACH_BANDS.findIndex((b) => r >= b.lo && r < b.hi);
    if (idx < 0) idx = COACH_BANDS.length - 1;
    return { rating: Math.round(r), fmtKey: primary[0], fmtLabel: primary[0][0].toUpperCase() + primary[0].slice(1), band: COACH_BANDS[idx], next: COACH_BANDS[idx + 1] || null };
  }
  function coachBiggestLeak() {
    const motifs = (stockfish.formats.overall && stockfish.formats.overall.motifs) || {};
    const entries = Object.entries(motifs).sort((a, b) => b[1] - a[1]);
    const pa = (stockfish.formats.overall && stockfish.formats.overall.phase_acpl) || {};
    let worstPhase = null, worstAcpl = -1;
    for (const ph of ["opening", "middlegame", "endgame"]) if ((pa[ph] || 0) > worstAcpl) { worstAcpl = pa[ph]; worstPhase = ph; }
    return { top: entries[0] || null, all: entries, worstPhase, worstAcpl };
  }
  function coachBandOrderRules(rules) {
    const order = coachBand().band.catOrder;
    return rules.map((r, i) => [r, i]).sort((a, b) => {
      const ca = order.indexOf(a[0].cat), cb = order.indexOf(b[0].cat);
      const pa = ca < 0 ? 99 : ca, pb = cb < 0 ? 99 : cb;
      return pa !== pb ? pa - pb : a[1] - b[1];
    }).map((x) => x[0]);
  }
  function renderCoachDashboard() {
    const b = coachBand();
    const bd = b.band;
    const leak = coachBiggestLeak();
    const puzzles = (stockfish.puzzles || []);
    const hasMotifs = leak.all.length > 0;

    // --- study split bars ---
    const splitRows = Object.entries(bd.split).map(([k, v]) =>
      `<div style="display:flex;align-items:center;gap:10px;margin:6px 0"><span style="min-width:150px;font-size:13px">${esc(k)}</span><div class="bar-track" style="flex:1;height:9px"><div class="bar-fill" style="width:${v}%"></div></div><span style="min-width:34px;text-align:right;font-size:12px;color:var(--text-muted)">${v}%</span></div>`).join("");
    const advList = bd.advices.map((a) => `<li style="margin:4px 0">${esc(a)}</li>`).join("");
    const leakLine = (hasMotifs && leak.top)
      ? `Your biggest single leak right now is <strong>${esc(leak.top[0])}</strong> (${leak.top[1]} flagged), and your eval jumps most in the <strong>${esc(leak.worstPhase || "middlegame")}</strong> (${leak.worstAcpl} ACPL). Weight your week toward fixing that.`
      : `Weight your week toward whatever is losing you the most games: play longer time controls and review every loss to find the pattern.`;

    // --- recurring mistakes (from your own flagged positions) ---
    let patternsCard = "";
    if (puzzles.length) {
      const byMotif = {};
      for (const p of puzzles) { const m = p.motif || "Other"; (byMotif[m] = byMotif[m] || { n: 0, cp: 0 }); byMotif[m].n++; byMotif[m].cp += (+p.cp_loss || 0); }
      const rows = Object.entries(byMotif).sort((a, b) => b[1].n - a[1].n).slice(0, 5);
      const maxN = Math.max(...rows.map((r) => r[1].n), 1);
      const bars = rows.map(([m, v]) =>
        `<div style="display:flex;align-items:center;gap:10px;margin:6px 0"><span style="min-width:190px;font-size:13px">${esc(m)}</span><div class="bar-track" style="flex:1;height:9px"><div class="bar-fill" style="width:${Math.round(100 * v.n / maxN)}%;background:var(--rose,#d95d5d)"></div></div><span style="min-width:120px;text-align:right;font-size:12px;color:var(--text-muted)">${v.n}× · avg ${Math.round(v.cp / v.n)}cp</span></div>`).join("");
      patternsCard = `
      <div class="card" style="padding:18px 20px;margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px">
          <h2 class="card-title" style="margin:0">🔁 Your Recurring Mistakes</h2>
          <button class="btn primary" id="coach-review-btn">Review them — guess first →</button>
        </div>
        <p style="color:var(--text-muted);font-size:13.5px;margin:0 0 12px">The same patterns show up across your ${puzzles.length} engine-flagged moments. <strong>Human-first:</strong> in the Tactics Lab, evaluate the position and commit a move <em>before</em> the engine reveals — judge the decision, not the result.</p>
        ${bars}
      </div>`;
    }

    // --- decision quality (anti outcome-bias), from cp_before + outcome ---
    let dqCard = "";
    if (puzzles.length) {
      let winSlip = 0, winSlipWon = 0, eqSlip = 0, loseSlip = 0;
      for (const p of puzzles) {
        const cb = +p.cp_before; if (!isFinite(cb)) continue;
        if (cb >= 200) { winSlip++; if (p.outcome === "win") winSlipWon++; }
        else if (cb <= -200) { loseSlip++; }
        else { eqSlip++; }
      }
      dqCard = `
      <div class="card" style="padding:18px 20px;margin-bottom:16px">
        <h2 class="card-title" style="margin:0 0 6px">⚖️ Decision Quality — don't let the result fool you</h2>
        <p style="color:var(--text-muted);font-size:13.5px;margin:0 0 12px">Where your flagged slips happened, by how the position stood <em>before</em> the move:</p>
        <div class="grid-3" style="gap:12px">
          <div class="fmt-card"><div style="font-size:22px;font-weight:800;color:var(--rose,#d95d5d)">${winSlip}</div><div style="font-size:12.5px;color:var(--text-muted)">slips while <strong>already winning</strong> (≥+2) — ${winSlipWon} of them you still won, so the result hid the error</div></div>
          <div class="fmt-card"><div style="font-size:22px;font-weight:800;color:var(--amber,#d4a853)">${eqSlip}</div><div style="font-size:12.5px;color:var(--text-muted)">slips in a <strong>roughly equal</strong> position — the real swing moments</div></div>
          <div class="fmt-card"><div style="font-size:22px;font-weight:800;color:var(--text-muted)">${loseSlip}</div><div style="font-size:12.5px;color:var(--text-muted)">slips while <strong>already worse</strong> (≤−2) — least costly; fight on instead</div></div>
        </div>
      </div>`;
    }

    return `
      <div class="card" style="padding:18px 20px;margin-bottom:16px;border-left:4px solid var(--amber,#d4a853);background:linear-gradient(90deg, rgba(212,168,83,.08), transparent)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
          <div>
            <div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--text-muted)">Your coaching band · ${esc(b.fmtLabel)} ${b.rating}</div>
            <h2 style="margin:4px 0 2px;font-size:22px">${bd.icon} The ${esc(bd.label)} — focus: ${esc(bd.focus)}</h2>
            <p style="margin:2px 0 0;color:var(--text-muted);font-size:13.5px">At your level the priorities below are reordered for you${b.next ? `, and the next rung up is the <strong>${esc(b.next.label)}</strong> (${b.next.lo}+), where <em>${esc(b.next.focus)}</em> takes over.` : "."}</p>
          </div>
        </div>
      </div>

      <div class="card" style="padding:18px 20px;margin-bottom:16px">
        <h2 class="card-title" style="margin:0 0 6px">🗂️ Your Study Plan</h2>
        <p style="color:var(--text-muted);font-size:13.5px;margin:0 0 12px">${leakLine}</p>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px">
          <div><div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px">Weekly time split for a ${esc(bd.label)}</div>${splitRows}</div>
          <div><div style="font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--text-muted);margin-bottom:6px">Three things to actually do</div><ul style="margin:0;padding-left:18px;font-size:13.5px">${advList}</ul></div>
        </div>
      </div>

      ${patternsCard}
      ${dqCard}`;
  }


  function renderPlaybookPage() {
    const allRules = coachBandOrderRules(buildPlaybookRules());
    const filtered = allRules.filter((r) => {
      if (playbookState.cat !== "all" && r.cat !== playbookState.cat) return false;
      if (playbookState.fmt !== "all" && !r.formats.includes(playbookState.fmt)) return false;
      return true;
    });
    const committedCnt = allRules.filter((r) => playbookState.committed.has(r.id)).length;
    const pct = Math.round((committedCnt / allRules.length) * 100);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🧭 Coach's Personal Playbook</h1>
          <p class="page-subtitle">
            <strong>${allRules.length} concrete, data-backed rules</strong> mined directly from your ${full.total_standard_3formats.toLocaleString()} ${platformLabel()} games${stockfish.browser_mode ? "" : ` &amp; ${stockfish.total_games_analyzed} Stockfish 19 audits`}. Check off rules as you actively adopt them.
          </p>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <span class="tag good" style="font-size:13.5px;padding:7px 13px">Practicing: ${committedCnt} / ${allRules.length} (${pct}%)</span>
          <button class="btn" id="btn-pb-print">🖨️ Print Playbook</button>
        </div>
      </div>

      ${renderCoachDashboard()}

      ${stockfish.browser_mode ? `
      <div class="card" style="padding:14px 18px;margin-bottom:18px;border-left:3px solid var(--accent, #d4a853)">
        <strong>Live profile (@${esc(full.username)})</strong> — all 12 rules below are generated from your loaded ${platformLabel()} games (openings, win/loss splits, tilt curves, castling, and clock stats). Deep Stockfish 19 tactical-motif puzzles require running Stockfish locally.
      </div>` : ""}

      <div class="card" style="padding:14px 18px;margin-bottom:18px">
        <div class="bar-top" style="margin-bottom:6px">
          <span class="bar-label">Playbook Adoption Progress</span>
          <span class="bar-val"><strong>${committedCnt} of ${allRules.length} rules active</strong></span>
        </div>
        <div class="bar-track" style="height:10px">
          <div class="bar-fill" style="width:${pct}%"></div>
        </div>
      </div>

      <div class="controls-row">
        <div class="seg-group" id="pb-cat-seg">
          ${[["all", "All Rules (" + allRules.length + ")"], ["mindset", "🧠 Mindset & Habits"], ["tactics", "⚔️ Middlegame & Tactics"], ["openings", "📖 Openings"], ["endgame", "⏱️ Clock & Endgame"]].map(([k, lbl]) => `
            <button class="seg-btn ${playbookState.cat === k ? "active" : ""}" data-cat="${k}">${lbl}</button>
          `).join("")}
        </div>
        <div class="seg-group" id="pb-fmt-seg">
          ${[["all", "All Formats"], ["rapid", "Rapid"], ["blitz", "Blitz"], ["bullet", "Bullet"]].map(([k, lbl]) => `
            <button class="seg-btn ${playbookState.fmt === k ? "active" : ""}" data-fmt="${k}">${lbl}</button>
          `).join("")}
        </div>
      </div>

      <div class="playbook-grid">
        ${filtered.map((r) => {
          const isDone = playbookState.committed.has(r.id);
          return `
            <div class="rule-card cat-${r.cat} ${isDone ? "committed" : ""}">
              <div class="rule-head">
                <div class="rule-title">${esc(r.title)}</div>
                <span class="tag ${r.badgeType}" style="white-space:nowrap">${esc(r.impact)}</span>
              </div>
              <div class="rule-proof">${r.proof}</div>
              <div class="rule-hard"><strong>Hard rule:</strong> ${esc(r.hardRule)}</div>
              <div class="rule-footer">
                <div class="rule-tags">
                  <span class="tag info">${esc(r.catLabel)}</span>
                  ${r.formats.map((fm) => `<span class="tag" style="background:var(--surface-2);color:var(--text-muted);text-transform:capitalize">${fm}</span>`).join("")}
                </div>
                <div style="display:flex;gap:8px;align-items:center">
                  ${r.action ? `<button class="btn tiny" data-rule-act="${r.id}">${esc(r.action.label)}</button>` : ""}
                  <button class="rule-check-btn ${isDone ? "active" : ""}" data-rule-toggle="${r.id}">
                    ${isDone ? "✅ Practicing" : "+ Commit"}
                  </button>
                </div>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;

    root.querySelectorAll("#pb-cat-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { playbookState.cat = b.dataset.cat; renderPlaybookPage(); });
    });
    root.querySelectorAll("#pb-fmt-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => { playbookState.fmt = b.dataset.fmt; renderPlaybookPage(); });
    });
    root.querySelectorAll("[data-rule-toggle]").forEach((b) => {
      b.addEventListener("click", () => {
        const id = b.dataset.ruleToggle;
        if (playbookState.committed.has(id)) playbookState.committed.delete(id);
        else playbookState.committed.add(id);
        savePlaybook();
        renderPlaybookPage();
      });
    });
    root.querySelectorAll("[data-rule-act]").forEach((b) => {
      b.addEventListener("click", () => {
        const rule = allRules.find((x) => x.id === b.dataset.ruleAct);
        if (rule && rule.action) rule.action.go();
      });
    });
    const rvBtn = document.getElementById("coach-review-btn");
    if (rvBtn) rvBtn.addEventListener("click", () => navigate("trainer"));
    const prBtn = document.getElementById("btn-pb-print");
    if (prBtn) prBtn.addEventListener("click", () => window.print());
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
    if (wp.active && wp.ids && wp.ids.length) {
      const byId = new Map(stockfish.puzzles.map((p) => [p.id, p]));
      return wp.ids.map((id) => byId.get(id)).filter(Boolean);
    }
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
    if (stockfish.browser_mode && !stockfish.puzzles.length) {
      root.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">🎯 Personalized Tactics &amp; Blunder Lab</h1>
            <p class="page-subtitle">No checkmate finishes found in @${esc(full.username)}'s loaded games. Try loading a wider timeframe above!</p>
          </div>
        </div>
        <div class="card">
          <div class="feedback-box info">
            <strong>Live Browser Mode (@${esc(full.username)}):</strong> Your full stats, openings, tilt analysis, Game Theater, Rivals, Chess DNA, Career Wrapped, and Ghost Bots are all live! Switch the timeframe to <em>All Time</em> to mine winning finishes from more games.
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn" id="tr-go-default">↩ Back to demo for 150 SF19 Puzzles</button>
          </div>
        </div>
      `;
      const b2 = document.getElementById("tr-go-default");
      if (b2) b2.addEventListener("click", () => resetToDefaultProfile());
      return;
    }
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
            ${stockfish.browser_mode
              ? `<strong>${total} winning checkmate finishes</strong> mined live from <strong>@${esc(full.username)}</strong>'s own ${platformLabel()} games (browser-verified). Click or drag a piece to solve!`
              : `Real positions from <strong>your own games</strong> where Stockfish 19 found a decisive move or caught a blunder. Click or drag a piece to its square — legal moves are shown, and you can play out the engine line after solving.`}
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

      ${(() => {
        const wpDone = Object.keys(wp.roundAttempted || {}).length;
        const wpOk = Object.values(wp.roundAttempted || {}).filter(Boolean).length;
        const wpElapsed = wp.active && wp.startedAt ? fmtDuration((Date.now() - wp.startedAt) / 1000) : "00:00";
        return `
        <div class="woodpecker-bar">
          <div class="wp-stats">
            <span style="font-weight:700">🪵 Woodpecker Cycle</span>
            ${wp.active ? `
              <span>Round <strong>${wp.round}</strong></span>
              <span>Progress <strong>${wpDone} / ${wp.ids.length}</strong></span>
              <span>Accuracy <strong>${wpDone ? Math.round((wpOk / wpDone) * 100) : 0}%</strong></span>
              <span>Time <strong class="mono" id="wp-timer">${wpElapsed}</strong></span>
            ` : `<span style="color:var(--text-muted)">Repeat the exact same set faster each round to lock in tactical patterns.</span>`}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            ${!wp.active ? `
              <select class="select-box" id="wp-size-sel" style="padding:4px 8px;font-size:12px" aria-label="Woodpecker set size">
                ${[20, 30, 50].map((n) => `<option value="${n}" ${wp.size === n ? "selected" : ""}>${n} puzzles</option>`).join("")}
                <option value="9999" ${wp.size >= 999 ? "selected" : ""}>All filtered</option>
              </select>
              <button class="btn primary tiny" id="wp-start">Start Cycle</button>
            ` : `
              <button class="btn primary tiny" id="wp-next-round">Finish Round ${wp.round} →</button>
              <button class="btn tiny" id="wp-exit">Exit Cycle</button>
            `}
          </div>
          ${wp.history && wp.history.length ? `
            <div class="wp-history">
              ${wp.history.map((h) => `<span class="wp-round-chip">R${h.round}: <strong>${h.accuracy}%</strong> (${h.solved}/${h.total}) • ${fmtDuration(h.timeSec)}</span>`).join("")}
            </div>` : ""}
        </div>`;
      })()}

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
              <span><strong>${esc(full.username)}</strong> (${pz.my_rating}) • ${pz.color === "white" ? "White to move" : "Black to move"}</span>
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
                ${pz.browser_puzzle
                  ? `(A real <strong>${esc(pz.motif)}</strong> finish from your ${esc(pz.tc)} victory!)`
                  : `(In the game you played a move that dropped <strong>${(pz.cp_loss / 100).toFixed(1)} pawns</strong>.)`}
              </div>
            `}

            ${(progFor(pz.id).wrong > 0 || (trainerState.feedback && trainerState.feedback.type === "error") || trainerState.revealed) ? (() => {
              const curTag = progFor(pz.id).missTag || "";
              return `
              <div class="miss-tag-bar">
                <span class="miss-tag-label">Why did you miss it?</span>
                ${MISS_TAGS.map((t) => `<button class="miss-tag-btn ${curTag === t ? "active" : ""}" data-miss-tag="${esc(t)}">${esc(t)}</button>`).join("")}
              </div>`;
            })() : ""}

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
              const tagRows = Object.entries(missTagCounts()).sort((a, b) => b[1] - a[1]);
              const maxTag = Math.max(...tagRows.map((x) => x[1]), 1);
              if (!rows.length && !tagRows.length) return "";
              return `
                ${rows.length ? `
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
                </div>` : ""}
                ${tagRows.length ? `
                <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
                  <div style="font-size:12px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:8px">Why you miss tactics</div>
                  <div class="bar-list">
                    ${tagRows.map(([t, cnt]) => `
                      <div class="bar-row">
                        <div class="bar-top">
                          <span class="bar-label">${esc(t)}</span>
                          <span class="bar-val"><strong>${cnt}</strong></span>
                        </div>
                        <div class="bar-track"><div class="bar-fill amber" style="width:${Math.round((cnt / maxTag) * 100)}%"></div></div>
                      </div>`).join("")}
                  </div>
                </div>` : ""}`;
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
    const wpSizeSel = document.getElementById("wp-size-sel");
    if (wpSizeSel) wpSizeSel.addEventListener("change", (e) => { wp.size = parseInt(e.target.value, 10) || 20; saveWp(); });
    const wpStart = document.getElementById("wp-start");
    if (wpStart) wpStart.addEventListener("click", () => {
      const pool = getFilteredPuzzles();
      if (!pool.length) return;
      const n = Math.min(pool.length, wp.size >= 999 ? pool.length : wp.size);
      wp.active = true; wp.round = 1; wp.startedAt = Date.now();
      wp.ids = pool.slice(0, n).map((p) => p.id);
      wp.roundAttempted = {};
      saveWp();
      trainerState.currentIdx = 0; resetPuzzleInteraction(); renderTrainerPage();
    });
    const wpNextRound = document.getElementById("wp-next-round");
    if (wpNextRound) wpNextRound.addEventListener("click", () => {
      const okCnt = Object.values(wp.roundAttempted || {}).filter(Boolean).length;
      const timeSec = wp.startedAt ? Math.round((Date.now() - wp.startedAt) / 1000) : 0;
      wp.history = (wp.history || []).concat([{ round: wp.round, timeSec, solved: okCnt, total: wp.ids.length, accuracy: wp.ids.length ? Math.round((okCnt / wp.ids.length) * 100) : 0 }]);
      wp.round += 1; wp.startedAt = Date.now(); wp.roundAttempted = {};
      saveWp();
      trainerState.currentIdx = 0; resetPuzzleInteraction(); renderTrainerPage();
    });
    const wpExit = document.getElementById("wp-exit");
    if (wpExit) wpExit.addEventListener("click", () => {
      stopWpTimer(); wp.active = false; wp.startedAt = null; saveWp(); renderTrainerPage();
    });
    startWpTimer();

    if (!pz) return;

    root.querySelectorAll("[data-miss-tag]").forEach((b) => {
      b.addEventListener("click", () => {
        const p = progFor(pz.id);
        const tag = b.dataset.missTag;
        p.missTag = p.missTag === tag ? null : tag;
        trainerState.progress[pz.id] = p;
        saveProgress();
        renderTrainerPage();
      });
    });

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
          html: pz.browser_puzzle
            ? `<strong>✅ Correct — ${esc(pz.best_san)}#</strong>! You matched the checkmate finish from your ${esc(pz.date)} victory!`
            : `<strong>✅ Correct — ${esc(pz.best_san)}</strong> is Stockfish 19's top move!<br/>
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

  /* ==================== 5. GAME THEATER & HALL OF FAME ==================== */
  function getTheaterGames() {
    const all = (highlights && highlights.games) ? highlights.games : [];
    if (theaterState.cat === "all") return all;
    return all.filter((g) => g.category === theaterState.cat);
  }

  function theaterCommentFor(game, ply, san, prevEval, curEval, isMate, prevQueens, curQueens) {
    const moveNum = Math.ceil(ply / 2);
    const side = ply % 2 === 1 ? "White" : "Black";
    if (ply === 0) {
      return { kind: "info", badge: "Opening", text: `${game.opening || "Game start"} — press Play or Space to watch.` };
    }
    if (isMate) {
      return { kind: "mate", badge: "👑 Checkmate", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — Checkmate! ${side} closes out the game.` };
    }
    if (game.key_ply && ply === game.key_ply) {
      return { kind: "key", badge: "⭐ Key Moment", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — the decisive turning point of this highlight.` };
    }
    const swing = curEval - prevEval;
    const moverSwing = ply % 2 === 1 ? swing : -swing;
    if (san.includes("=")) {
      return { kind: "key", badge: "♕ Promotion", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — ${side} promotes a pawn!` };
    }
    if (prevQueens === 2 && curQueens === 1 && san.includes("x")) {
      return { kind: "info", badge: "⚔️ Queen Capture", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — a queen leaves the board.` };
    }
    if (prevQueens === 1 && curQueens === 0 && san.includes("x")) {
      return { kind: "info", badge: "♟️ Endgame", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — queens are traded, entering the endgame.` };
    }
    if (san === "O-O" || san === "O-O-O") {
      return { kind: "info", badge: "🏰 Castling", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — ${side} castles ${san === "O-O-O" ? "queenside" : "kingside"} for king safety.` };
    }
    if (san.includes("+")) {
      return { kind: "warn", badge: "⚡ Check", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — forcing check by ${side}.` };
    }
    if (san.includes("x") && Math.abs(moverSwing) >= 180) {
      return { kind: "key", badge: "💥 Tactical Blow", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — sharp capture shifting the balance.` };
    }
    if (san.includes("x")) {
      return { kind: "info", badge: "Capture", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — ${side} captures on ${san.slice(-2).replace(/[+#]/g, "")}.` };
    }
    if (ply <= 12) {
      return { kind: "info", badge: "Opening", text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san} — developing in the ${game.opening || "opening"}.` };
    }
    return { kind: "neutral", badge: `Move ${moveNum}`, text: `${moveNum}.${ply % 2 === 0 ? ".." : ""} ${san}` };
  }

  function countQueens(fen) {
    const board = (fen || "").split(" ")[0];
    let q = 0;
    for (let i = 0; i < board.length; i++) if (board[i] === "Q" || board[i] === "q") q++;
    return q;
  }

  function buildGamePositions(game) {
    if (theaterState._cacheId === game.id && theaterState._cachePos.length) {
      return theaterState._cachePos;
    }
    const g = new MiniChess();
    const evalFn = (window.ChessBots && window.ChessBots.evalBoard) ? window.ChessBots.evalBoard : null;
    const initFen = g.fen();
    let prevEval = 0;
    let prevQ = 2;
    const pos = [{
      fen: initFen, lastMove: null, san: null, ply: 0,
      evalCp: 0, isMate: null,
      comment: theaterCommentFor(game, 0, "", 0, 0, null, 2, 2),
    }];
    for (let i = 0; i < game.moves.length; i++) {
      const san = game.moves[i];
      const m = g.moveSan(san);
      if (!m) break;
      const ply = i + 1;
      const fen = g.fen();
      let isMate = null;
      let evalCp = prevEval;
      if (g.isCheckmate()) {
        isMate = ply % 2 === 1 ? "w" : "b";
        evalCp = isMate === "w" ? 9999 : -9999;
      } else if (evalFn) {
        evalCp = Math.round(evalFn(g));
      }
      const curQ = countQueens(fen);
      const comment = theaterCommentFor(game, ply, san, prevEval, evalCp, isMate, prevQ, curQ);
      pos.push({ fen, lastMove: { from: m.fromName, to: m.toName }, san, ply, evalCp, isMate, comment });
      prevEval = evalCp;
      prevQ = curQ;
    }
    theaterState._cacheId = game.id;
    theaterState._cachePos = pos;
    return pos;
  }

  function theaterEvalPct(evalCp, isMate) {
    if (isMate === "w") return 98;
    if (isMate === "b") return 2;
    const cp = Math.max(-1200, Math.min(1200, evalCp || 0));
    return Math.round(50 + 46 * (2 / (1 + Math.exp(-cp / 260)) - 1));
  }

  function fmtTheaterEval(evalCp, isMate) {
    if (isMate === "w") return "M";
    if (isMate === "b") return "-M";
    const v = ((evalCp || 0) / 100).toFixed(1);
    return (evalCp || 0) >= 0 ? `+${v}` : v;
  }

  // Flicker-free in-place update of board, eval bar, captured pieces, commentary, scrubber, and move tape.
  function syncTheaterPly(playAudio) {
    const list = getTheaterGames();
    const game = list[theaterState.idx];
    if (!game) return;
    const positions = buildGamePositions(game);
    const maxPly = positions.length - 1;
    if (theaterState.ply > maxPly) theaterState.ply = maxPly;
    if (theaterState.ply < 0) theaterState.ply = 0;
    const cur = positions[theaterState.ply];
    const flipped = (typeof theaterState.flipOverride === "boolean") ? theaterState.flipOverride : (game.color === "black");

    const arrows = [];
    if (engine.eval && engine.eval.fen === cur.fen && engine.eval.data) {
      const bm = (engine.eval.data.pv && engine.eval.data.pv[0]) || engine.eval.data.bestmove;
      if (bm && bm.length >= 4) arrows.push({ from: bm.slice(0, 2), to: bm.slice(2, 4), color: "#38bdf8" });
    }

    const boardEl = document.getElementById("theater-board");
    if (boardEl) {
      ChessUI.renderBoard(boardEl, { fen: cur.fen, flipped, lastMove: cur.lastMove, arrows });
    }

    // Eval bar (hidden during Engine-Off Study Mode until revealed)
    const hideEval = theaterState.studyMode && !theaterState.studyRevealed;
    const evPct = theaterEvalPct(cur.evalCp, cur.isMate);
    const whiteFill = document.getElementById("th-eval-white");
    const evalBar = document.getElementById("th-eval-bar");
    const evalLbl = document.getElementById("th-eval-lbl");
    if (evalBar) {
      evalBar.classList.toggle("flipped", flipped);
      evalBar.classList.toggle("study-hidden", hideEval);
    }
    if (whiteFill) whiteFill.style.height = (hideEval ? 50 : evPct) + "%";
    if (evalLbl) {
      if (hideEval) {
        evalLbl.textContent = "?";
        evalLbl.className = "eval-label";
      } else {
        evalLbl.textContent = fmtTheaterEval(cur.evalCp, cur.isMate);
        const whiteWinning = (cur.evalCp || 0) >= 0;
        evalLbl.className = "eval-label " + (whiteWinning ? "w-lead" : "b-lead");
      }
    }

    // Captured pieces
    if (ChessUI && ChessUI.materialDiff && ChessUI.renderCapturedHtml) {
      const cap = ChessUI.materialDiff(cur.fen);
      const topEl = document.getElementById("th-cap-top");
      const botEl = document.getElementById("th-cap-bot");
      const topWhite = flipped;
      if (topEl) topEl.innerHTML = topWhite ? ChessUI.renderCapturedHtml(cap.byWhite, cap.whiteAdv) : ChessUI.renderCapturedHtml(cap.byBlack, cap.blackAdv);
      if (botEl) botEl.innerHTML = topWhite ? ChessUI.renderCapturedHtml(cap.byBlack, cap.blackAdv) : ChessUI.renderCapturedHtml(cap.byWhite, cap.whiteAdv);
    }

    // Move counter & scrubber
    const curMoveNum = theaterState.ply === 0 ? 0 : Math.ceil(theaterState.ply / 2);
    const cntEl = document.getElementById("th-move-counter");
    if (cntEl) cntEl.textContent = `Move ${curMoveNum} / ${game.full_moves}`;
    const scrubEl = document.getElementById("th-scrubber");
    if (scrubEl) scrubEl.value = String(theaterState.ply);

    // Play/Pause button label
    const playBtn = document.getElementById("th-play");
    if (playBtn) playBtn.textContent = theaterState.playing ? "⏸ Pause" : "▶ Play";

    // Live commentary bar (spoiler-free in Study Mode until revealed)
    const commEl = document.getElementById("th-commentary");
    if (commEl && cur.comment) {
      if (hideEval) {
        commEl.className = "theater-commentary";
        commEl.innerHTML = `<span class="tag info">Study Mode</span> <span>Move ${curMoveNum}: ${cur.san ? esc(cur.san) : "Start"} — think first, then reveal eval.</span>`;
      } else {
        const c = cur.comment;
        const tagCls = c.kind === "mate" ? "good" : c.kind === "key" ? "warn" : c.kind === "warn" ? "bad" : "info";
        commEl.className = "theater-commentary " + (c.kind || "");
        commEl.innerHTML = `<span class="tag ${tagCls}">${esc(c.badge)}</span> <span>${esc(c.text)}</span>`;
      }
    }

    // Sync Study Mode note box for the active ply
    const studyTa = document.getElementById("th-study-note");
    const studyCritBtn = document.getElementById("th-study-crit");
    if (studyTa || studyCritBtn) {
      const allNotes = loadStudyNotes();
      const gNotes = allNotes[game.id] || {};
      const entry = gNotes[theaterState.ply] || { critical: false, text: "" };
      if (studyTa) studyTa.value = entry.text || "";
      if (studyCritBtn) {
        studyCritBtn.classList.toggle("active", !!entry.critical);
        studyCritBtn.textContent = entry.critical ? "⭐ Critical Moment" : "☆ Mark Critical";
      }
    }

    // Highlight active move in tape without re-rendering
    const tape = document.getElementById("th-move-tape");
    if (tape) {
      const prevAct = tape.querySelector(".move-btn.active");
      if (prevAct) prevAct.classList.remove("active");
      const nextAct = tape.querySelector(`.move-btn[data-ply="${theaterState.ply}"]`);
      if (nextAct) {
        nextAct.classList.add("active");
        nextAct.scrollIntoView({ block: "nearest" });
      }
    }

    // Tactile sound
    if (playAudio && cur.san && ChessUI && ChessUI.playSound) {
      ChessUI.playSound(ChessUI.soundForSan(cur.san));
    }
  }

  function scheduleTheaterTick() {
    if (theaterState.timer) { clearTimeout(theaterState.timer); theaterState.timer = null; }
    if (!theaterState.playing || currentPage !== "theater") return;
    const list = getTheaterGames();
    const game = list[theaterState.idx];
    if (!game) { stopTheaterTimer(); return; }
    const maxPly = buildGamePositions(game).length - 1;

    if (theaterState.ply < maxPly) {
      theaterState.timer = setTimeout(() => {
        if (!theaterState.playing || currentPage !== "theater") return;
        theaterState.ply += 1;
        syncTheaterPly(true);
        scheduleTheaterTick();
      }, theaterState.speed);
    } else if (theaterState.reel && list.length > 1) {
      theaterState.timer = setTimeout(() => {
        if (!theaterState.playing || currentPage !== "theater") return;
        theaterState.idx = (theaterState.idx + 1) % list.length;
        theaterState.ply = 0;
        theaterState.flipOverride = null;
        renderTheaterPage();
        scheduleTheaterTick();
      }, 2400);
    } else {
      theaterState.playing = false;
      syncTheaterPly(false);
    }
  }

  function renderTheaterPage() {
    const allGames = (highlights && highlights.games) ? highlights.games : [];
    const list = getTheaterGames();
    if (theaterState.idx >= list.length) theaterState.idx = 0;
    const game = list[theaterState.idx] || null;
    if (engine.status === "unknown") probeEngine();

    const cats = [
      ["all", `All (${allGames.length})`],
      ["giants", "🏆 Giant Slayers"],
      ["masterpieces", "💎 Masterpieces"],
      ["sacrifices", "🔥 Sacrificial Mates"],
      ["miniatures", "⚡ Miniatures"],
      ["endgames", "♟️ Endgame Grinds"],
      ["yearly", "📅 Through the Years"],
    ];

    if (!game) {
      root.innerHTML = `<div class="card">No highlight games loaded. Run <code>scripts/extract_highlights.py</code> to generate them.</div>`;
      return;
    }

    const positions = buildGamePositions(game);
    const maxPly = positions.length - 1;
    if (theaterState.ply > maxPly) theaterState.ply = maxPly;
    if (theaterState.ply < 0) theaterState.ply = 0;
    const cur = positions[theaterState.ply];
    const flipped = (typeof theaterState.flipOverride === "boolean") ? theaterState.flipOverride : (game.color === "black");
    const meName = full.username || "saumitraphatak";
    const topPlayer = flipped
      ? (game.color === "white" ? `${meName} (${game.my_rating})` : `${game.opponent} (${game.opp_rating})`)
      : (game.color === "white" ? `${game.opponent} (${game.opp_rating})` : `${meName} (${game.my_rating})`);
    const botPlayer = flipped
      ? (game.color === "white" ? `${game.opponent} (${game.opp_rating})` : `${meName} (${game.my_rating})`)
      : (game.color === "white" ? `${meName} (${game.my_rating})` : `${game.opponent} (${game.opp_rating})`);

    const rows = [];
    for (let i = 0; i < game.moves.length; i += 2) {
      rows.push({ num: Math.floor(i / 2) + 1, wPly: i + 1, wSan: game.moves[i], bPly: i + 2, bSan: game.moves[i + 1] || null });
    }

    const soundOn = ChessUI && ChessUI.isSoundEnabled ? ChessUI.isSoundEnabled() : true;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🎬 Hall of Fame &amp; Game Theater</h1>
          <p class="page-subtitle">
            Watch your <strong>${allGames.length} greatest games</strong> ${stockfish.browser_mode ? "from your archive" : "from 2020–2026"} replay live with an evaluation bar, material tracker, and play-by-play commentary.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn ${theaterState.studyMode ? "reel-on" : ""}" id="th-study" title="Hide eval bar and annotate moves yourself first">🙈 ${theaterState.studyMode ? "Study Mode: ON" : "Study Mode"}</button>
          <button class="btn" id="th-sound" title="Toggle board sound (M)">${soundOn ? "🔊 Sound" : "🔇 Muted"}</button>
          <button class="btn ${theaterState.cinema ? "reel-on" : ""}" id="th-cinema" title="Expand board into focused Cinema Mode (C)">🎬 ${theaterState.cinema ? "Exit Cinema" : "Cinema Mode"}</button>
          <button class="btn" id="th-random">🎲 Random</button>
          <button class="btn ${theaterState.reel ? "reel-on" : ""}" id="th-reel" title="Automatically play through games one after another">
            🔁 Auto-Reel: ${theaterState.reel ? "ON" : "OFF"}
          </button>
        </div>
      </div>

      <div class="controls-row">
        <div class="seg-group" id="th-cat-seg" style="flex-wrap:wrap">
          ${cats.map(([k, lbl]) => `
            <button class="seg-btn ${theaterState.cat === k ? "active" : ""}" data-cat="${k}">${lbl}</button>
          `).join("")}
        </div>
      </div>

      <div class="trainer-grid ${theaterState.cinema ? "theater-cinema" : ""}">
        <div class="board-shell">
          <div class="board-top-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong>${esc(topPlayer)}</strong>
              <span class="cap-strip" id="th-cap-top"></span>
            </div>
            <span class="tag info" style="text-transform:uppercase">${esc(game.tc)} • ${game.year}</span>
          </div>

          <div class="theater-stage">
            <div class="eval-bar ${flipped ? "flipped" : ""}" id="th-eval-bar" title="Live positional &amp; material evaluation">
              <div class="eval-fill-white" id="th-eval-white" style="height:50%"></div>
              <span class="eval-label" id="th-eval-lbl">0.0</span>
            </div>
            <div class="theater-board-wrap">
              <div id="theater-board"></div>
            </div>
          </div>

          <div class="board-bottom-bar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong>${esc(botPlayer)}</strong>
              <span class="cap-strip" id="th-cap-bot"></span>
            </div>
            <span>
              <button class="btn tiny" id="th-flip" title="Flip board (F)">⇅ Flip</button>
              <span id="th-move-counter">Move 0 / ${game.full_moves}</span>
            </span>
          </div>

          <div class="theater-commentary" id="th-commentary"></div>

          ${theaterState.studyMode ? (() => {
            const allNotes = loadStudyNotes();
            const gNotes = allNotes[game.id] || {};
            const curEntry = gNotes[theaterState.ply] || { critical: false, text: "" };
            const savedEntries = Object.entries(gNotes)
              .filter(([, v]) => v && (v.critical || (v.text && v.text.trim())))
              .sort((a, b) => Number(a[0]) - Number(b[0]));
            return `
            <div class="study-panel">
              <div class="study-panel-head">
                <span>📝 Engine-Off Reflection (Botvinnik Method)</span>
                <button class="btn tiny" id="th-study-reveal">${theaterState.studyRevealed ? "🙈 Hide Eval Again" : "👁️ Reveal Eval &amp; Key Moment"}</button>
              </div>
              <textarea class="study-textarea" id="th-study-note" placeholder="What were you calculating here? What is your opponent's threat or plan?"></textarea>
              <div class="study-actions">
                <button class="btn tiny ${curEntry.critical ? "amber" : ""}" id="th-study-crit">${curEntry.critical ? "⭐ Critical Moment" : "☆ Mark Critical"}</button>
                <button class="btn primary tiny" id="th-study-save">Save Note</button>
                ${theaterState.studyRevealed && game.key_ply ? `<span class="tag warn">Actual key moment: Move ${Math.ceil(game.key_ply / 2)}</span>` : ""}
              </div>
              ${savedEntries.length ? `
                <div class="study-notes-list">
                  ${savedEntries.map(([pl, v]) => `
                    <div class="study-note-item" data-jump-ply="${pl}">
                      <span>${v.critical ? "⭐ " : ""}<strong>Move ${Math.ceil(Number(pl) / 2)}:</strong> ${esc(v.text || "Marked as critical moment")}</span>
                      <span style="color:var(--text-dim)">→</span>
                    </div>`).join("")}
                </div>` : ""}
            </div>`;
          })() : ""}

          <input type="range" class="theater-scrubber" id="th-scrubber" min="0" max="${maxPly}" value="${theaterState.ply}" aria-label="Scrub game moves" />

          <div class="theater-controls">
            <button class="btn tiny" id="th-start" title="Start">⏮</button>
            <button class="btn tiny" id="th-prev" title="Previous move (←)">◀</button>
            <button class="btn primary" id="th-play" title="Play / Pause (Space)">${theaterState.playing ? "⏸ Pause" : "▶ Play"}</button>
            <button class="btn tiny" id="th-next" title="Next move (→)">▶</button>
            <button class="btn tiny" id="th-end" title="Final position">⏭</button>
            <button class="btn amber tiny" id="th-key" title="Jump to the decisive moment">⭐ Key Moment</button>
            <select class="select-box" id="th-speed" aria-label="Playback speed" style="margin-left:auto;padding:5px 8px;font-size:12px">
              <option value="1400" ${theaterState.speed === 1400 ? "selected" : ""}>0.5× Chill</option>
              <option value="850" ${theaterState.speed === 850 ? "selected" : ""}>1× Normal</option>
              <option value="500" ${theaterState.speed === 500 ? "selected" : ""}>1.5× Fast</option>
              <option value="260" ${theaterState.speed === 260 ? "selected" : ""}>2.5× Blitz</option>
            </select>
          </div>

          <div class="card-note" style="margin-top:8px">
            Shortcuts: <span class="mono">Space</span> Play/Pause • <span class="mono">← / →</span> Step • <span class="mono">F</span> Flip • <span class="mono">C</span> Cinema • <span class="mono">M</span> Mute
          </div>

          ${engine.status === "ok" ? (() => {
            const ev = engine.eval && engine.eval.fen === cur.fen ? engine.eval : null;
            return `
            <div class="engine-panel">
              <div class="engine-row">
                <span class="pv-label">🔎 Live engine</span>
                <button class="btn tiny" id="th-analyze">Analyze position</button>
                <span class="engine-name mono">${esc(engine.name || "Stockfish")}</span>
              </div>
              ${ev && ev.loading ? `<div class="engine-out mono">Analyzing at depth ${engine.depth}…</div>` : ""}
              ${ev && ev.error ? `<div class="engine-out error">Engine error: ${esc(ev.error)}</div>` : ""}
              ${ev && ev.data ? `
                <div class="engine-out">
                  <strong class="mono">${fmtEngineScore(ev.data.score)}</strong>
                  at depth ${ev.data.depth ?? engine.depth} •
                  best <strong class="mono">${esc(pvToSan(cur.fen, (ev.data.pv || []).slice(0, 1)) || ev.data.bestmove || "")}</strong><br/>
                  <span style="color:var(--text-muted)">line: <span class="mono">${esc(pvToSan(cur.fen, ev.data.pv || []))}</span></span>
                </div>` : ""}
            </div>`;
          })() : ""}
        </div>

        <div class="card" style="margin-bottom:0">
          <div class="card-header" style="margin-bottom:10px">
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              <span class="tag good">${esc(game.cat_label)}</span>
              <span class="tag warn">${esc(game.badge)}</span>
              ${game.my_acc ? `<span class="tag info">${game.my_acc}% acc</span>` : ""}
            </div>
            <span class="card-note">Game ${theaterState.idx + 1} of ${list.length}</span>
          </div>

          <h2 style="font-size:17px;font-weight:700;margin-bottom:6px;line-height:1.3">${esc(game.headline)}</h2>
          <div class="feedback-box info" style="margin-bottom:12px">${esc(game.story)}</div>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;font-size:12.5px;color:var(--text-muted)">
            <span><strong>${esc(game.eco)}</strong> • ${esc(game.opening)} • ${esc(game.date)}</span>
            <a class="pill-link ${navigator.onLine ? "" : "disabled"}" id="th-game-link" href="${esc(game.url)}" target="_blank" rel="noopener"
               style="padding:5px 10px;font-size:12px"
               title="${navigator.onLine ? `Open this game on ${platformLabel()}` : `You're offline — reconnect to open ${platformLabel()}`}">${platformLabel()} ↗</a>
          </div>

          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px">
            Moves (click any move to jump • gold border = key moment)
          </div>
          <div class="move-tape" id="th-move-tape">
            ${rows.map((r) => `
              <div class="move-num">${r.num}.</div>
              <button class="move-btn ${theaterState.ply === r.wPly ? "active" : ""} ${game.key_ply === r.wPly ? "key-ply" : ""}" data-ply="${r.wPly}">${esc(r.wSan)}</button>
              ${r.bSan ? `<button class="move-btn ${theaterState.ply === r.bPly ? "active" : ""} ${game.key_ply === r.bPly ? "key-ply" : ""}" data-ply="${r.bPly}">${esc(r.bSan)}</button>` : `<div></div>`}
            `).join("")}
          </div>

          <div style="font-size:11.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.04em">
            Hall of Fame Queue (${list.length} games)
          </div>
          <div class="hof-list">
            ${list.map((g, i) => `
              <button class="hof-item ${i === theaterState.idx ? "active" : ""}" data-gidx="${i}">
                <div style="min-width:0">
                  <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(g.headline)}</div>
                  <div style="font-size:11.5px;color:var(--text-dim)">${esc(g.date)} • ${g.tc.toUpperCase()} • ${g.my_rating} vs ${esc(g.opponent)} (${g.opp_rating}) • ${g.full_moves}m</div>
                </div>
                <span class="tag ${i === theaterState.idx ? "good" : "warn"}" style="white-space:nowrap">${esc(g.badge)}</span>
              </button>
            `).join("")}
          </div>
        </div>
      </div>
    `;

    syncTheaterPly(false);

    // Wire category filter
    root.querySelectorAll("#th-cat-seg .seg-btn").forEach((b) => {
      b.addEventListener("click", () => {
        stopTheaterTimer();
        theaterState.cat = b.dataset.cat;
        theaterState.idx = 0;
        theaterState.ply = 0;
        theaterState.flipOverride = null;
        renderTheaterPage();
      });
    });

    // Wire playback controls (flicker-free in-place updates)
    const setPly = (p, withAudio) => {
      stopTheaterTimer();
      theaterState.ply = Math.max(0, Math.min(maxPly, p));
      syncTheaterPly(!!withAudio);
    };
    document.getElementById("th-start").addEventListener("click", () => setPly(0, false));
    document.getElementById("th-prev").addEventListener("click", () => setPly(theaterState.ply - 1, true));
    document.getElementById("th-next").addEventListener("click", () => setPly(theaterState.ply + 1, true));
    document.getElementById("th-end").addEventListener("click", () => setPly(maxPly, true));
    document.getElementById("th-key").addEventListener("click", () => setPly(Math.min(maxPly, game.key_ply || maxPly), true));
    document.getElementById("th-scrubber").addEventListener("input", (e) => setPly(parseInt(e.target.value, 10), false));
    document.getElementById("th-play").addEventListener("click", () => {
      if (theaterState.playing) {
        stopTheaterTimer();
        syncTheaterPly(false);
      } else {
        if (theaterState.ply >= maxPly) theaterState.ply = 0;
        theaterState.playing = true;
        syncTheaterPly(false);
        scheduleTheaterTick();
      }
    });
    document.getElementById("th-speed").addEventListener("change", (e) => {
      theaterState.speed = parseInt(e.target.value, 10);
      if (theaterState.playing) scheduleTheaterTick();
    });
    document.getElementById("th-flip").addEventListener("click", () => {
      theaterState.flipOverride = !flipped;
      renderTheaterPage();
    });
    document.getElementById("th-sound").addEventListener("click", () => {
      if (ChessUI && ChessUI.setSoundEnabled) {
        const next = !ChessUI.isSoundEnabled();
        ChessUI.setSoundEnabled(next);
        const btn = document.getElementById("th-sound");
        if (btn) btn.textContent = next ? "🔊 Sound" : "🔇 Muted";
        if (next) ChessUI.playSound("move");
      }
    });
    const thStudy = document.getElementById("th-study");
    if (thStudy) thStudy.addEventListener("click", () => {
      theaterState.studyMode = !theaterState.studyMode;
      theaterState.studyRevealed = false;
      renderTheaterPage();
    });
    const thStudyReveal = document.getElementById("th-study-reveal");
    if (thStudyReveal) thStudyReveal.addEventListener("click", () => {
      theaterState.studyRevealed = !theaterState.studyRevealed;
      renderTheaterPage();
    });
    const saveCurStudyNote = (toggleCrit) => {
      const allNotes = loadStudyNotes();
      const gNotes = allNotes[game.id] || (allNotes[game.id] = {});
      const curEntry = gNotes[theaterState.ply] || { critical: false, text: "" };
      const ta = document.getElementById("th-study-note");
      if (ta) curEntry.text = ta.value.trim();
      if (toggleCrit) curEntry.critical = !curEntry.critical;
      gNotes[theaterState.ply] = curEntry;
      saveStudyNotes(allNotes);
      renderTheaterPage();
    };
    const thStudyCrit = document.getElementById("th-study-crit");
    if (thStudyCrit) thStudyCrit.addEventListener("click", () => saveCurStudyNote(true));
    const thStudySave = document.getElementById("th-study-save");
    if (thStudySave) thStudySave.addEventListener("click", () => saveCurStudyNote(false));
    root.querySelectorAll("[data-jump-ply]").forEach((el) => {
      el.addEventListener("click", () => setPly(parseInt(el.dataset.jumpPly, 10), true));
    });
    document.getElementById("th-cinema").addEventListener("click", () => {
      theaterState.cinema = !theaterState.cinema;
      renderTheaterPage();
    });
    document.getElementById("th-reel").addEventListener("click", () => {
      theaterState.reel = !theaterState.reel;
      if (theaterState.reel && !theaterState.playing) {
        if (theaterState.ply >= maxPly) theaterState.ply = 0;
        theaterState.playing = true;
        renderTheaterPage();
        scheduleTheaterTick();
      } else {
        renderTheaterPage();
      }
    });
    document.getElementById("th-random").addEventListener("click", () => {
      stopTheaterTimer();
      if (list.length > 1) {
        let nextIdx = theaterState.idx;
        while (nextIdx === theaterState.idx) nextIdx = Math.floor(Math.random() * list.length);
        theaterState.idx = nextIdx;
      }
      theaterState.ply = 0;
      theaterState.flipOverride = null;
      theaterState.playing = true;
      renderTheaterPage();
      scheduleTheaterTick();
    });

    const thAnalyze = document.getElementById("th-analyze");
    if (thAnalyze) thAnalyze.addEventListener("click", () => {
      const c = buildGamePositions(game)[theaterState.ply];
      if (c) analyzePosition(c.fen);
    });

    const thLink = document.getElementById("th-game-link");
    if (thLink && !navigator.onLine) thLink.addEventListener("click", (e) => e.preventDefault());

    root.querySelectorAll("#th-move-tape .move-btn").forEach((b) => {
      b.addEventListener("click", () => setPly(parseInt(b.dataset.ply, 10), true));
    });
    root.querySelectorAll(".hof-item").forEach((b) => {
      b.addEventListener("click", () => {
        stopTheaterTimer();
        theaterState.idx = parseInt(b.dataset.gidx, 10);
        theaterState.ply = 0;
        theaterState.flipOverride = null;
        renderTheaterPage();
      });
    });
  }

  // Keyboard shortcuts for Game Theater
  document.addEventListener("keydown", (e) => {
    if (currentPage !== "theater") return;
    const tag = (e.target && e.target.tagName) || "";
    if (["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return;
    const list = getTheaterGames();
    const game = list[theaterState.idx];
    if (!game) return;
    const maxPly = buildGamePositions(game).length - 1;
    if (e.code === "Space") {
      e.preventDefault();
      if (theaterState.playing) {
        stopTheaterTimer();
        syncTheaterPly(false);
      } else {
        if (theaterState.ply >= maxPly) theaterState.ply = 0;
        theaterState.playing = true;
        syncTheaterPly(false);
        scheduleTheaterTick();
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      stopTheaterTimer();
      theaterState.ply = Math.max(0, theaterState.ply - 1);
      syncTheaterPly(true);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stopTheaterTimer();
      theaterState.ply = Math.min(maxPly, theaterState.ply + 1);
      syncTheaterPly(true);
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      const fl = (typeof theaterState.flipOverride === "boolean") ? theaterState.flipOverride : (game.color === "black");
      theaterState.flipOverride = !fl;
      renderTheaterPage();
    } else if (e.key === "c" || e.key === "C") {
      e.preventDefault();
      theaterState.cinema = !theaterState.cinema;
      renderTheaterPage();
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      if (ChessUI && ChessUI.setSoundEnabled) {
        const next = !ChessUI.isSoundEnabled();
        ChessUI.setSoundEnabled(next);
        const btn = document.getElementById("th-sound");
        if (btn) btn.textContent = next ? "🔊 Sound" : "🔇 Muted";
      }
    }
  });

  /* ==================== LIVE PLAYER SWITCHER ==================== */
  function playbookStorageKey() {
    const uname = (full.username || "saumitraphatak").toLowerCase();
    return uname === defaultBundle.username.toLowerCase() ? "cc_playbook_committed" : `cc_playbook_committed_${uname}`;
  }

  function applyProfile(bundle) {
    stopTheaterTimer();
    stopWpTimer();
    window.CHESS_DATA = bundle.data;
    window.CHESS_ACTIVITY = bundle.activity;
    window.CHESS_EXTRAS = bundle.extras;
    full = bundle.data.full;
    stockfish = bundle.data.stockfish;
    highlights = bundle.data.highlights;
    activity = bundle.activity;
    isDefaultProfile = !!bundle.isDefault;

    overviewState.heatFmt = "overall";
    theaterState.cat = "all"; theaterState.idx = 0; theaterState.ply = 0; theaterState.studyRevealed = false;
    theaterState._cacheId = null; theaterState._cachePos = []; theaterState.flipOverride = null;
    trainerState.fmt = "all"; trainerState.motif = "all"; trainerState.phase = "all"; trainerState.status = "all"; trainerState.currentIdx = 0;
    trainerState.flipOverride = null;
    trainerState.progress = loadProgress();
    wp = loadWp();
    session.attempts = 0; session.solved = 0; session.firstTry = 0; session.streak = 0; session.bestStreak = 0;
    engine.eval = null;
    resetPuzzleInteraction();
    openingsState.fmt = "overall"; openingsState.color = "white"; openingsState.mode = "most_played";
    openingsState.search = ""; openingsState.sortKey = null;
    playbookState.cat = "all"; playbookState.fmt = "all";
    try {
      playbookState.committed = new Set(JSON.parse(safeStore.getItem(playbookStorageKey()) || "[]"));
    } catch (e) { playbookState.committed = new Set(); }
    if (window.ChessExtras && window.ChessExtras.resetState) window.ChessExtras.resetState();
    if (window.ChessCoachChat && window.ChessCoachChat.resetState) window.ChessCoachChat.resetState();
    if (window.ChessEndgames && window.ChessEndgames.resetState) window.ChessEndgames.resetState();
    syncSidebarAndSwitcher();
    render();
  }

  function resetToDefaultProfile() {
    const psErr = document.getElementById("ps-error");
    const psProg = document.getElementById("ps-progress-wrap");
    const psIn = document.getElementById("ps-username");
    if (psErr) psErr.classList.add("hidden");
    if (psProg) psProg.classList.add("hidden");
    if (psIn) psIn.value = "";
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("user");
      u.searchParams.delete("range");
      u.searchParams.delete("site");
      window.history.replaceState({}, "", u.toString());
    } catch (e) { /* file:// */ }
    applyProfile(defaultBundle);
  }

  async function triggerLiveLoad(username, monthsLimit, platform) {
    if (!window.ChessLiveLoader) return;
    const clean = String(username || "").trim();
    if (!clean) return;
    const plat = platform === "lichess" ? "lichess" : "chesscom";
    // Always fetch live data even for the default username; "Back to demo" restores the cached snapshot.
    const psProg = document.getElementById("ps-progress-wrap");
    const psFill = document.getElementById("ps-fill");
    const psStatus = document.getElementById("ps-status");
    const psErr = document.getElementById("ps-error");
    const psBtn = document.getElementById("ps-load-btn");

    if (psErr) psErr.classList.add("hidden");
    if (psProg) psProg.classList.remove("hidden");
    if (psBtn) { psBtn.disabled = true; psBtn.textContent = "Loading…"; }

    try {
      const bundle = await window.ChessLiveLoader.loadUserProfile(clean, monthsLimit, (p, msg) => {
        if (psFill) psFill.style.width = `${p}%`;
        if (psStatus) psStatus.textContent = msg;
      }, plat);
      applyProfile(bundle);
      try {
        const u = new URL(window.location.href);
        u.searchParams.set("user", bundle.username);
        if (monthsLimit != null) u.searchParams.set("range", String(monthsLimit));
        u.searchParams.set("site", plat);
        window.history.replaceState({}, "", u.toString());
      } catch (e) { /* file:// */ }
      setTimeout(() => { if (psProg) psProg.classList.add("hidden"); }, 1200);
    } catch (err) {
      if (psProg) psProg.classList.add("hidden");
      if (psErr) {
        psErr.textContent = err && err.message ? err.message : String(err);
        psErr.classList.remove("hidden");
      }
    } finally {
      if (psBtn) { psBtn.disabled = false; psBtn.textContent = "Analyze My Stats"; }
    }
  }

  const psForm = document.getElementById("ps-form");
  if (psForm) {
    psForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const u = (document.getElementById("ps-username") || {}).value || "";
      const r = parseInt((document.getElementById("ps-range") || {}).value || "12", 10);
      const p = (document.getElementById("ps-platform") || {}).value || "chesscom";
      triggerLiveLoad(u, r, p);
    });
  }
  const psPlatform = document.getElementById("ps-platform");
  if (psPlatform) {
    psPlatform.addEventListener("change", () => {
      const inEl = document.getElementById("ps-username");
      if (inEl) inEl.setAttribute("placeholder", psPlatform.value === "lichess" ? "Try your Lichess username…" : "Try your Chess.com username…");
    });
  }
  const psReset = document.getElementById("ps-reset-btn");
  if (psReset) psReset.addEventListener("click", resetToDefaultProfile);
  const psShare = document.getElementById("ps-share-btn");
  if (psShare) {
    psShare.addEventListener("click", () => {
      const url = window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(() => {
          psShare.textContent = "✅ Copied!";
          setTimeout(() => { psShare.textContent = "🔗 Share"; }, 1600);
        });
      }
    });
  }
  const psTour = document.getElementById("ps-tour-btn");
  if (psTour) {
    psTour.addEventListener("click", () => {
      overviewState.welcomeDismissed = false;
      try { safeStore.removeItem("cc_welcome_dismissed"); } catch (e) { /* ignore */ }
      navigate("overview");
    });
  }

  // Initial render (and auto-load ?user=<username> if present in URL)
  render();
  try {
    const params = new URLSearchParams(window.location.search);
    const qUser = params.get("user");
    if (qUser) {
      const qRange = params.get("range") != null ? parseInt(params.get("range"), 10) : 12;
      const qSite = params.get("site") === "lichess" ? "lichess" : "chesscom";
      const inEl = document.getElementById("ps-username");
      const selEl = document.getElementById("ps-range");
      const platEl = document.getElementById("ps-platform");
      if (inEl) inEl.value = qUser;
      if (selEl && !isNaN(qRange)) selEl.value = String(qRange);
      if (platEl) platEl.value = qSite;
      triggerLiveLoad(qUser, isNaN(qRange) ? 12 : qRange, qSite);
    }
  } catch (e) { /* ignore */ }
})();
