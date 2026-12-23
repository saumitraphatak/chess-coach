/* ===================================================================
   Coach Chat — offline natural-language Q&A over the loaded profile.
   No LLM / no network: a keyword-intent engine that reads
   window.CHESS_DATA.full (works for the default profile AND any
   live-loaded chess.com username). Answers questions like:
     "what's my track record in the Sicilian?"
     "how do I improve in the London?"
     "best and worst openings", "how do I do as Black?",
     "my blitz stats", "most played opening".
   =================================================================== */
(function () {
  "use strict";

  const log = []; // {role:'user'|'coach', q?, title?, html?}
  let navRef = null;

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function full() {
    return (window.CHESS_DATA && window.CHESS_DATA.full) || null;
  }
  function isLive() {
    return !!(window.CHESS_DATA && window.CHESS_DATA.stockfish && window.CHESS_DATA.stockfish.browser_mode);
  }
  function who() {
    const f = full();
    return (f && (f.username || (f.profile && f.profile.username))) || "you";
  }
  function pct(n) { return (Math.round(n * 10) / 10); }
  function rec(w, l, d) { return `${w}W–${l}L–${d}D`; }
  function scoreTag(s) {
    const cls = s >= 55 ? "good" : s <= 45 ? "bad" : "info";
    return `<span class="tag ${cls}">${pct(s)}% score</span>`;
  }
  function g(fmt) { const f = full(); return f && f.formats && f.formats[fmt]; }

  /* ---------- opening index (deduped across overall W+B) ---------- */
  function openingIndex() {
    const f = full();
    const out = [];
    if (!f || !f.formats || !f.formats.overall) return out;
    const ov = f.formats.overall.openings;
    if (!ov) return out;
    const seen = new Set();
    ["white", "black"].forEach((color) => {
      const node = ov[color] || {};
      ["most_played", "best", "worst"].forEach((bucket) => {
        (node[bucket] || []).forEach((o) => {
          const key = color + "|" + o.eco + "|" + o.name;
          if (seen.has(key)) return;
          seen.add(key);
          out.push(Object.assign({ color }, o));
        });
      });
    });
    return out;
  }

  /* ---------- opening families & synonyms ----------
     aka      = keywords to detect the family in the USER'S question
     prefixes = how chess.com opening NAMES begin for this family
                (names read "<Family> <Variation>", e.g. "Sicilian
                Defense French Variation", so we prefix-match names to
                avoid a sub-word like "French" leaking across families). */
  const FAMILIES = [
    { canon: "Sicilian Defense", aka: ["sicilian", "najdorf", "dragon", "sveshnikov", "taimanov", "scheveningen"], prefixes: ["sicilian"] },
    { canon: "French Defense", aka: ["french defense", "french defence", "the french"], prefixes: ["french"] },
    { canon: "Caro-Kann Defense", aka: ["caro-kann", "caro kann", "caro"], prefixes: ["caro"] },
    { canon: "Italian Game", aka: ["italian", "giuoco", "fried liver"], prefixes: ["italian", "giuoco"] },
    { canon: "Ruy López / Spanish", aka: ["ruy", "lopez", "spanish"], prefixes: ["ruy", "spanish"] },
    { canon: "Scotch Game", aka: ["scotch"], prefixes: ["scotch"] },
    { canon: "London System", aka: ["london"], prefixes: ["london"] },
    { canon: "Queen's Gambit & Slav", aka: ["queens gambit", "queen's gambit", "qgd", "qga", "slav", "semi-slav", "semi slav"], prefixes: ["queens gambit", "slav", "semi-slav", "semi slav"] },
    { canon: "King's Indian Defense", aka: ["kings indian", "king's indian", "kid"], prefixes: ["kings indian defense", "king's indian defense"] },
    { canon: "Nimzo / Bogo-Indian", aka: ["nimzo", "bogo"], prefixes: ["nimzo", "bogo"] },
    { canon: "Grünfeld Defense", aka: ["grunfeld", "grünfeld"], prefixes: ["grunfeld", "grünfeld", "gruenfeld"] },
    { canon: "English Opening", aka: ["english"], prefixes: ["english"] },
    { canon: "Scandinavian Defense", aka: ["scandinavian", "scandi", "center counter"], prefixes: ["scandinavian"] },
    { canon: "Pirc / Modern", aka: ["pirc", "modern defense"], prefixes: ["pirc", "modern defense"] },
    { canon: "Vienna Game", aka: ["vienna"], prefixes: ["vienna"] },
    { canon: "Petrov / Russian", aka: ["petrov", "petroff", "russian game"], prefixes: ["petrov", "russian game"] },
    { canon: "Catalan Opening", aka: ["catalan"], prefixes: ["catalan"] },
    { canon: "Benoni / Benko", aka: ["benoni", "benko"], prefixes: ["benoni", "benko"] },
    { canon: "Dutch Defense", aka: ["dutch"], prefixes: ["dutch"] },
    { canon: "Alekhine Defense", aka: ["alekhine"], prefixes: ["alekhine"] },
    { canon: "Réti Opening", aka: ["reti", "réti"], prefixes: ["reti", "réti"] },
    { canon: "Bird's Opening", aka: ["bird"], prefixes: ["bird"] },
    { canon: "King's Gambit", aka: ["kings gambit", "king's gambit"], prefixes: ["kings gambit", "king's gambit"] },
    { canon: "Trompowsky Attack", aka: ["trompowsky", "tromp"], prefixes: ["trompowsky"] },
    { canon: "Four Knights", aka: ["four knights"], prefixes: ["four knights"] },
    { canon: "Philidor Defense", aka: ["philidor"], prefixes: ["philidor"] }
  ];

  function matchFamily(q) {
    for (const fam of FAMILIES) {
      for (const t of fam.aka) {
        if (q.includes(t)) return { fam };
      }
    }
    return null;
  }

  // Aggregate every indexed opening whose NAME starts with any prefix.
  function aggregate(prefixes) {
    const idx = openingIndex();
    const hits = idx.filter((o) => {
      const n = o.name.toLowerCase();
      return prefixes.some((p) => n.startsWith(p));
    });
    const tot = { games: 0, wins: 0, losses: 0, draws: 0, white: 0, black: 0 };
    hits.forEach((o) => {
      tot.games += o.games; tot.wins += o.wins; tot.losses += o.losses; tot.draws += o.draws;
      tot[o.color] += o.games;
    });
    tot.score = tot.games ? (tot.wins + 0.5 * tot.draws) / tot.games * 100 : 0;
    // most common specific line + best/worst line within the family (min 8 games)
    const byGames = hits.slice().sort((a, b) => b.games - a.games);
    const sized = hits.filter((o) => o.games >= 8).sort((a, b) => b.score_rate - a.score_rate);
    return { hits, tot, top: byGames[0], best: sized[0], worst: sized[sized.length - 1] };
  }

  /* ---------- individual answerers ---------- */
  function ansOpeningRecord(canon, agg, improve) {
    if (!agg.tot.games) {
      return { title: canon, html: `<p>I don't see any <strong>${esc(canon)}</strong> games in @${esc(who())}'s most-played repertoire. Either it comes up rarely, or it's filed under a specific variation name I didn't match. Try a specific line, or ask about one of the openings below.</p>` + chipRow(suggestOpenings())};
    }
    const t = agg.tot;
    const wShare = t.games ? Math.round(t.white / t.games * 100) : 0;
    let html = `<p>Across <strong>${t.games.toLocaleString()}</strong> games in the ${esc(canon)} family, ${esc(who())} scores ${scoreTag(t.score)} &nbsp;(${rec(t.wins, t.losses, t.draws)}).</p>`;
    html += `<p class="chat-sub">Color split: <strong>${wShare}%</strong> as White, <strong>${100 - wShare}%</strong> as Black.</p>`;
    if (agg.best && agg.worst && agg.best !== agg.worst) {
      html += `<div class="chat-cards">
        <div class="chat-card good"><div class="cc-k">Best line (≥8 games)</div><div class="cc-v">${esc(agg.best.name)}</div><div class="cc-s">${pct(agg.best.score_rate)}% over ${agg.best.games} games</div></div>
        <div class="chat-card bad"><div class="cc-k">Weakest line (≥8 games)</div><div class="cc-v">${esc(agg.worst.name)}</div><div class="cc-s">${pct(agg.worst.score_rate)}% over ${agg.worst.games} games</div></div>
      </div>`;
    } else if (agg.top) {
      html += `<p class="chat-sub">Most frequent line: <strong>${esc(agg.top.name)}</strong> (${agg.top.games} games, ${pct(agg.top.score_rate)}%).</p>`;
    }
    if (improve) html += improveTip(canon, agg);
    return { title: `Track record — ${canon}`, html };
  }

  function improveTip(canon, agg) {
    const f = full();
    const base = f && f.formats && f.formats.overall ? f.formats.overall.score_rate : 50;
    const t = agg.tot;
    const bits = [];
    if (t.score < base - 3) {
      bits.push(`This family scores <strong>${pct(base - t.score)} pts below</strong> your overall ${pct(base)}% — it's a net drag right now.`);
    } else if (t.score > base + 3) {
      bits.push(`You're <strong>${pct(t.score - base)} pts above</strong> your overall ${pct(base)}% here — lean into it.`);
    } else {
      bits.push(`It tracks your overall level (${pct(base)}%), so it's neither a strength nor a leak.`);
    }
    if (agg.best && agg.worst && agg.best !== agg.worst && (agg.best.score_rate - agg.worst.score_rate) >= 12) {
      bits.push(`Your results swing a lot by variation — you're at ${pct(agg.best.score_rate)}% in the ${esc(agg.best.name)} but only ${pct(agg.worst.score_rate)}% in the ${esc(agg.worst.name)}. Narrowing to the lines that work would raise the average fast.`);
    }
    const hiTimeout = agg.hits.filter((o) => o.games >= 10 && o.timeout_loss_pct >= 18).sort((a, b) => b.timeout_loss_pct - a.timeout_loss_pct)[0];
    if (hiTimeout) {
      bits.push(`Clock watch: <strong>${pct(hiTimeout.timeout_loss_pct)}%</strong> of your losses in the ${esc(hiTimeout.name)} are on time — you likely know the ideas but burn the clock. Pre-move the theory moves.`);
    }
    const wShare = t.games ? t.white / t.games : 0.5;
    if (wShare > 0.7) bits.push(`You almost always reach this as White — fine, but it means you can't steer into it with Black.`);
    return `<div class="chat-improve"><div class="ci-head">How to improve 🎯</div><ul>` + bits.map((b) => `<li>${b}</li>`).join("") + `</ul></div>`;
  }

  function ansBestWorst() {
    const idx = openingIndex().filter((o) => o.games >= 15);
    if (!idx.length) return { title: "Openings", html: `<p>Not enough games yet to rank openings for @${esc(who())}.</p>` };
    const best = idx.slice().sort((a, b) => b.score_rate - a.score_rate).slice(0, 3);
    const worst = idx.slice().sort((a, b) => a.score_rate - b.score_rate).slice(0, 3);
    const row = (o) => `<div class="chat-card ${o.score_rate >= 50 ? "good" : "bad"}"><div class="cc-k">${o.color === "white" ? "♙ White" : "♟ Black"} · ${o.games}g</div><div class="cc-v">${esc(o.name)}</div><div class="cc-s">${pct(o.score_rate)}% · ${rec(o.wins, o.losses, o.draws)}</div></div>`;
    return {
      title: "Best & worst openings",
      html: `<p><strong>Top performers</strong> (≥15 games):</p><div class="chat-cards">${best.map(row).join("")}</div>
             <p style="margin-top:14px"><strong>Toughest for you</strong>:</p><div class="chat-cards">${worst.map(row).join("")}</div>
             <p class="chat-sub">Tip: your biggest, easiest rating gain is usually cutting the worst line from your repertoire rather than polishing the best.</p>`
    };
  }

  function ansColor(color) {
    const f = full();
    const ov = f && f.formats && f.formats.overall;
    const cs = ov && ov.color_stats && ov.color_stats[color];
    if (!cs) return { title: "Color record", html: `<p>No color breakdown available.</p>` };
    const other = color === "white" ? "black" : "white";
    const os = ov.color_stats[other];
    let html = `<p>As <strong>${color === "white" ? "White ♙" : "Black ♟"}</strong>, @${esc(who())} scores ${scoreTag(cs.score_rate)} over <strong>${cs.games.toLocaleString()}</strong> games (${rec(cs.wins, cs.losses, cs.draws)}).</p>`;
    if (os) html += `<p class="chat-sub">For contrast, ${other === "white" ? "White" : "Black"} is ${pct(os.score_rate)}%. ${cs.score_rate >= os.score_rate ? "This is your stronger color." : "You're stronger with the other color."}</p>`;
    // best opening for this color
    const idx = openingIndex().filter((o) => o.color === color && o.games >= 12).sort((a, b) => b.score_rate - a.score_rate);
    if (idx[0]) html += `<p class="chat-sub">Best weapon here: <strong>${esc(idx[0].name)}</strong> (${pct(idx[0].score_rate)}% over ${idx[0].games}).</p>`;
    return { title: `Record as ${color}`, html };
  }

  function ansFormat(fmt) {
    const s = g(fmt);
    if (!s || !s.games) return { title: fmt, html: `<p>No ${esc(fmt)} games found for @${esc(who())}.</p>` };
    const label = fmt.charAt(0).toUpperCase() + fmt.slice(1);
    let html = `<p><strong>${label}</strong>: ${scoreTag(s.score_rate)} over <strong>${s.games.toLocaleString()}</strong> games (${rec(s.wins, s.losses, s.draws)}).</p>`;
    const rate = s.current_rating || s.first_rating;
    if (rate) html += `<p class="chat-sub">Rating: <strong>${rate}</strong>${s.peak_rating ? ` (peak ${s.peak_rating})` : ""}.</p>`;
    const idx = openingIndex();
    return { title: `${label} snapshot`, html };
  }

  function ansOverall() {
    const ov = g("overall");
    if (!ov) return { title: "Overview", html: `<p>No data loaded.</p>` };
    const fmts = ["rapid", "blitz", "bullet"].map((k) => { const s = g(k); return s && s.games ? `${k.charAt(0).toUpperCase() + k.slice(1)} ${pct(s.score_rate)}%` : null; }).filter(Boolean);
    return {
      title: "Overall",
      html: `<p>@${esc(who())} has <strong>${ov.games.toLocaleString()}</strong> games at ${scoreTag(ov.score_rate)} (${rec(ov.wins, ov.losses, ov.draws)}).</p>
             <p class="chat-sub">By format: ${esc(fmts.join(" · "))}.</p>
             <p class="chat-sub">Ask me about a specific opening, a color, or how to improve a weak spot.</p>`
    };
  }

  function ansMostPlayed() {
    const f = full();
    const ov = f && f.formats && f.formats.overall && f.formats.overall.openings;
    if (!ov) return { title: "Most played", html: `<p>No opening data.</p>` };
    const w = ov.white && ov.white.most_played && ov.white.most_played[0];
    const b = ov.black && ov.black.most_played && ov.black.most_played[0];
    let html = `<p>Your bread-and-butter openings:</p><div class="chat-cards">`;
    if (w) html += `<div class="chat-card"><div class="cc-k">♙ White</div><div class="cc-v">${esc(w.name)}</div><div class="cc-s">${w.games} games · ${pct(w.score_rate)}%</div></div>`;
    if (b) html += `<div class="chat-card"><div class="cc-k">♟ Black</div><div class="cc-v">${esc(b.name)}</div><div class="cc-s">${b.games} games · ${pct(b.score_rate)}%</div></div>`;
    html += `</div>`;
    return { title: "Most-played openings", html };
  }

  function ansImproveGeneric() {
    const idx = openingIndex().filter((o) => o.games >= 15).sort((a, b) => a.score_rate - b.score_rate);
    const fmts = ["rapid", "blitz", "bullet"].map((k) => g(k)).filter((s) => s && s.games > 20).sort((a, b) => a.score_rate - b.score_rate);
    let html = `<p>Here's where the easy points are for @${esc(who())}:</p><ul class="chat-list">`;
    if (idx[0]) html += `<li><strong>Weakest opening:</strong> ${esc(idx[0].name)} (${idx[0].color}, ${pct(idx[0].score_rate)}% over ${idx[0].games}). Either learn it properly or sidestep it.</li>`;
    if (fmts[0]) html += `<li><strong>Toughest format:</strong> ${fmts[0] === g("rapid") ? "Rapid" : fmts[0] === g("blitz") ? "Blitz" : "Bullet"} at ${pct(fmts[0].score_rate)}% — slow down or play fewer of these on tilt.</li>`;
    html += `<li>Ask me <em>"how do I improve in the &lt;opening&gt;"</em> for a line-by-line read.</li></ul>`;
    return { title: "Where to improve", html };
  }

  /* ---------- router ---------- */
  function route(qRaw) {
    const q = " " + qRaw.toLowerCase().replace(/[^\w\s'&-]/g, " ").replace(/\s+/g, " ") + " ";
    const improve = /\b(improve|better|get good|work on|fix|struggle|weak|bad at|help with)\b/.test(q);

    // best / worst openings
    if (/\b(best|strongest|top|worst|weakest)\b/.test(q) && /\b(opening|openings|defense|defence)\b/.test(q)) {
      return ansBestWorst();
    }
    // opening family (track record / improve in X)
    const fm = matchFamily(q);
    if (fm) {
      const agg = aggregate(fm.fam.prefixes);
      return ansOpeningRecord(fm.fam.canon, agg, improve);
    }
    // color
    if (/\b(as|with|playing)\s+white\b/.test(q) || /\bwhite\b/.test(q) && /\b(record|track|score|do i|doing|results)\b/.test(q)) return ansColor("white");
    if (/\b(as|with|playing)\s+black\b/.test(q) || /\bblack\b/.test(q) && /\b(record|track|score|do i|doing|results)\b/.test(q)) return ansColor("black");
    // formats
    if (/\brapid\b/.test(q)) return ansFormat("rapid");
    if (/\bblitz\b/.test(q)) return ansFormat("blitz");
    if (/\bbullet\b/.test(q)) return ansFormat("bullet");
    // most played
    if (/\bmost\s+(played|common|frequent)\b/.test(q) || /\bmain\s+opening/.test(q) || /\bwhat do i (play|open)/.test(q)) return ansMostPlayed();
    // generic improve
    if (improve) return ansImproveGeneric();
    // overall record
    if (/\b(overall|in general|how am i|how do i do|track record|win rate|my stats|summary|doing)\b/.test(q)) return ansOverall();

    // free-form opening phrase after a preposition
    const m = qRaw.toLowerCase().match(/(?:in|against|with|vs|versus|playing)\s+(?:the\s+)?([a-z' -]{3,30})/);
    if (m) {
      const term = m[1].trim().replace(/\b(opening|defense|defence|variation|system|game|line)\b/g, "").trim();
      if (term.length >= 3) {
        const agg = aggregate([term]); // prefix-match on name
        if (agg.tot.games) return ansOpeningRecord(term.replace(/\b\w/g, (c) => c.toUpperCase()), agg, improve);
      }
    }
    return fallback();
  }

  function suggestOpenings() {
    // 4 of the user's actually-played families, for chips
    const idx = openingIndex().sort((a, b) => b.games - a.games);
    const picks = [];
    const used = new Set();
    for (const o of idx) {
      const fm = FAMILIES.find((f) => f.prefixes.some((p) => o.name.toLowerCase().startsWith(p)));
      const canon = fm ? fm.canon : o.name;
      if (used.has(canon)) continue;
      used.add(canon);
      picks.push(canon);
      if (picks.length >= 4) break;
    }
    return picks.map((p) => `What's my track record in the ${p.replace(/ (Defense|Opening|Game|System).*$/, "")}?`);
  }

  function fallback() {
    return {
      title: "I can answer from your games",
      html: `<p>I read @${esc(who())}'s actual ${(full() && full().platform === "lichess") ? "Lichess" : "Chess.com"} results. Try one of these:</p>` +
        chipRow(["What's my track record in the Sicilian?", "How do I improve in the London?", "Best and worst openings", "How do I do as Black?", "My blitz stats", "What should I work on?"])
    };
  }

  function chipRow(arr) {
    return `<div class="chat-chips">` + arr.map((c) => `<button class="chat-chip" data-q="${esc(c)}">${esc(c)}</button>`).join("") + `</div>`;
  }

  /* ---------- public ask ---------- */
  function ask(qRaw) {
    const q = (qRaw || "").trim();
    if (!q) return;
    log.push({ role: "user", q });
    let res;
    try { res = full() ? route(q) : { title: "", html: `<p>No profile is loaded yet. Use the username bar at the top to load your games.</p>` }; }
    catch (e) { res = { title: "", html: `<p>I couldn't parse that one. Try asking about a specific opening, color, or format.</p>` }; }
    log.push({ role: "coach", title: res.title, html: res.html });
    rerender();
  }

  /* ---------- rendering ---------- */
  function transcriptHTML() {
    if (!log.length) {
      return `<div class="chat-empty">
        <div class="chat-empty-icon">♟️</div>
        <p>Ask me anything about <strong>@${esc(who())}</strong>'s games — openings, colors, formats, or what to work on. I answer straight from the loaded results, no guessing.</p>
        ${chipRow(["What's my track record in the Sicilian?", "How do I improve in the London?", "Best and worst openings", "How do I do as Black?", "My blitz stats", "What should I work on?"])}
      </div>`;
    }
    return log.map((m) => {
      if (m.role === "user") return `<div class="chat-row user"><div class="chat-bubble user">${esc(m.q)}</div></div>`;
      return `<div class="chat-row coach"><div class="chat-bubble coach">${m.title ? `<div class="chat-answer-title">${esc(m.title)}</div>` : ""}${m.html}</div></div>`;
    }).join("");
  }

  function rerender() {
    const t = document.getElementById("chat-transcript");
    if (t) { t.innerHTML = transcriptHTML(); wireChips(t); t.scrollTop = t.scrollHeight; }
  }

  function wireChips(scope) {
    (scope || document).querySelectorAll(".chat-chip").forEach((b) => {
      b.addEventListener("click", () => { ask(b.dataset.q); const inp = document.getElementById("chat-input"); if (inp) inp.value = ""; });
    });
  }

  function renderPage(root, navigate) {
    navRef = navigate || navRef;
    const live = isLive();
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">💬 Ask Your Coach</h1>
          <p class="page-subtitle">Plain-English questions about <strong>@${esc(who())}</strong>'s real games — openings, colors, formats, and where to improve.${live ? " <span class=\"tag good\" style=\"margin-left:6px\">Live profile</span>" : ""}</p>
        </div>
      </div>

      <div class="chat-wrap">
        <div class="chat-transcript" id="chat-transcript">${transcriptHTML()}</div>
        <form class="chat-inputbar" id="chat-form" autocomplete="off">
          <input class="chat-input" id="chat-input" type="text" placeholder="e.g. What's my track record in the Caro-Kann?" aria-label="Ask your coach" />
          <button class="btn primary" id="chat-send" type="submit">Ask</button>
        </form>
        <p class="chat-foot">Answers come only from the loaded game data on this device — nothing is sent anywhere.</p>
      </div>`;

    const form = document.getElementById("chat-form");
    const inp = document.getElementById("chat-input");
    if (form) form.addEventListener("submit", (e) => { e.preventDefault(); ask(inp.value); inp.value = ""; inp.focus(); });
    wireChips(root);
    const t = document.getElementById("chat-transcript");
    if (t) t.scrollTop = t.scrollHeight;
  }

  function resetState() { log.length = 0; }

  window.ChessCoachChat = { renderPage, ask, resetState, _log: log };
})();
