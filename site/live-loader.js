/*
 * live-loader.js — Client-side Chess.com Public API fetcher & analyzer.
 * Lets any visitor enter their Chess.com username in the browser and compute
 * the full dashboard (Overview, Rapid/Blitz/Bullet, Game Theater, Playbook,
 * Openings, Activity Heatmap, Ghost Bots, Brilliance Mate Puzzles, Chess DNA,
 * Rivals, and Career Wrapped) with zero backend.
 */
(function () {
  "use strict";

  const MiniChess = window.MiniChess;
  const Bots = window.ChessBots;
  const API = "https://api.chess.com/pub";

  const WIN_CODES = new Set(["win"]);
  const DRAW_CODES = new Set([
    "agreed", "repetition", "stalemate", "insufficient",
    "50move", "timevsinsufficient",
  ]);

  function round1(x) { return Math.round(x * 10) / 10; }
  function pct(num, den) { return den ? round1((100 * num) / den) : 0; }
  function avg(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

  function cleanOpeningFromUrl(url, eco) {
    if (!url) return eco ? `ECO ${eco}` : "Unknown Opening";
    try {
      const slug = url.split("/openings/")[1] || "";
      const clean = decodeURIComponent(slug.split("?")[0])
        .replace(/-\d+\.\.\..*$/, "")
        .replace(/-\d+\..*$/, "")
        .replace(/-/g, " ")
        .trim();
      return clean || (eco ? `ECO ${eco}` : "Unknown Opening");
    } catch (e) {
      return eco ? `ECO ${eco}` : "Unknown Opening";
    }
  }

  function extractPgnMoves(pgn) {
    if (!pgn) return { moves: [], lowTime: false };
    // Strip headers
    const body = pgn.replace(/^\[.*?\]\s*$/gm, " ").trim();
    // Detect low clock (< 15s) in [%clk h:mm:ss(.d)]
    let lowTime = false;
    const clkRe = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/g;
    let m;
    while ((m = clkRe.exec(body)) !== null) {
      const secs = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
      if (secs > 0 && secs < 15) { lowTime = true; break; }
    }
    // Strip comments, NAGs, move numbers, results
    const stripped = body
      .replace(/\{[^}]*\}/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\$\d+/g, " ")
      .replace(/\d+\.+/g, " ")
      .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, " ");
    const tokens = stripped.split(/\s+/).filter((t) =>
      t && /^[KQRBNOa-h][a-h1-8x=+#\-O]*$/.test(t)
    );
    return { moves: tokens, lowTime };
  }

  function extractHeader(pgn, key) {
    if (!pgn) return "";
    const m = pgn.match(new RegExp(`\\[${key}\\s+"([^"]*)"\\]`));
    return m ? m[1] : "";
  }

  function parseGame(raw, userLower) {
    if (!raw || raw.rules !== "chess") return null;
    const tc = raw.time_class;
    if (tc !== "rapid" && tc !== "blitz" && tc !== "bullet") return null;
    const wUser = (raw.white && raw.white.username) || "";
    const bUser = (raw.black && raw.black.username) || "";
    const isWhite = wUser.toLowerCase() === userLower;
    if (!isWhite && bUser.toLowerCase() !== userLower) return null;

    const me = isWhite ? raw.white : raw.black;
    const opp = isWhite ? raw.black : raw.white;
    const myRes = me.result || "";
    const oppRes = opp.result || "";

    let outcome = "loss";
    let endReason = myRes || "unknown";
    if (WIN_CODES.has(myRes)) {
      outcome = "win";
      endReason = oppRes || "resigned";
    } else if (DRAW_CODES.has(myRes)) {
      outcome = "draw";
      endReason = myRes;
    }

    const { moves, lowTime } = extractPgnMoves(raw.pgn || "");
    const fullMoves = Math.ceil(moves.length / 2);
    const eco = extractHeader(raw.pgn || "", "ECO") || "—";
    const ecoUrl = raw.eco || extractHeader(raw.pgn || "", "ECOUrl") || "";
    const opening = cleanOpeningFromUrl(ecoUrl, eco);

    const endTime = raw.end_time || 0;
    const dt = new Date(endTime * 1000);
    const year = dt.getFullYear();
    const month = `${year}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const date = `${month}-${String(dt.getDate()).padStart(2, "0")}`;
    const hour = dt.getHours();
    const weekday = (dt.getDay() + 6) % 7; // Mon=0 .. Sun=6

    // Castling & early queen for player's moves
    let castled = "none";
    let earlyQueen = false;
    for (let i = isWhite ? 0 : 1; i < moves.length; i += 2) {
      const mv = moves[i];
      if (castled === "none") {
        if (mv === "O-O" || mv === "O-O+" || mv === "O-O#") castled = "kingside";
        else if (mv === "O-O-O" || mv === "O-O-O+" || mv === "O-O-O#") castled = "queenside";
      }
      if (i < 12 && mv.startsWith("Q")) earlyQueen = true;
    }

    const acc = raw.accuracies || null;
    const myAcc = acc ? (isWhite ? acc.white : acc.black) : null;
    const oppAcc = acc ? (isWhite ? acc.black : acc.white) : null;

    return {
      tc,
      color: isWhite ? "white" : "black",
      outcome,
      end_reason: endReason,
      my_rating: me.rating || 0,
      opp_rating: opp.rating || 0,
      opponent: opp.username || "unknown",
      end_time: endTime,
      year,
      month,
      date,
      hour,
      weekday,
      eco,
      opening,
      my_acc: typeof myAcc === "number" ? round1(myAcc) : null,
      opp_acc: typeof oppAcc === "number" ? round1(oppAcc) : null,
      url: raw.url || "",
      moves,
      full_moves: fullMoves,
      low_time: lowTime,
      castled,
      early_queen: earlyQueen,
    };
  }

  function scorePts(g) { return g.outcome === "win" ? 1 : g.outcome === "draw" ? 0.5 : 0; }

  function emptyFormat() {
    const zLen = { games: 0, pct: 0, win_rate: 0, score_rate: 0 };
    return {
      games: 0, wins: 0, losses: 0, draws: 0,
      win_rate: 0, loss_rate: 0, draw_rate: 0, score_rate: 0,
      current_rating: 0, peak_rating: 0, first_rating: 0,
      recent_100: { games: 0, wins: 0, losses: 0, draws: 0, win_rate: 0 },
      accuracy: { count: 0, avg: null, avg_win: null, avg_loss: null },
      color_stats: {
        white: { games: 0, wins: 0, losses: 0, draws: 0, win_rate: 0, score_rate: 0 },
        black: { games: 0, wins: 0, losses: 0, draws: 0, win_rate: 0, score_rate: 0 },
      },
      win_reasons: {}, loss_reasons: {}, draw_reasons: {},
      rating_history: [],
      openings: {
        white: { most_played: [], best: [], worst: [] },
        black: { most_played: [], best: [], worst: [] },
      },
      usual_moves: { white_first: [], black_vs_e4: [], black_vs_d4: [], white_lines: [], black_lines: [] },
      castling: {
        kingside: { ...zLen }, queenside: { ...zLen }, none: { ...zLen },
      },
      early_queen: { yes_games: 0, yes_pct: 0, yes_win_rate: 0, no_win_rate: 0 },
      length_buckets: {
        "Short (<20 moves)": { ...zLen },
        "Medium (20-35 moves)": { ...zLen },
        "Long / Endgame (36+ moves)": { ...zLen },
      },
      avg_moves: { all: 0, win: 0, loss: 0 },
      tilt: [], time_of_day: [], opponent_diff: [],
      time_trouble: {
        games_with_clock: 0, low_time_games: 0, low_time_pct: 0,
        low_time_loss_rate: 0, timeout_loss_pct: 0, timeout_win_pct: 0,
      },
    };
  }

  function analyzeFormat(games) {
    if (!games.length) return emptyFormat();
    const sorted = games.slice().sort((a, b) => a.end_time - b.end_time);
    const n = sorted.length;
    let wins = 0, losses = 0, draws = 0;
    let peak = 0;
    const winReasons = {}, lossReasons = {}, drawReasons = {};
    const accAll = [], accWin = [], accLoss = [];
    const colMap = {
      white: { g: 0, w: 0, d: 0, l: 0 },
      black: { g: 0, w: 0, d: 0, l: 0 },
    };
    const castleMap = {
      kingside: { g: 0, w: 0, d: 0 },
      queenside: { g: 0, w: 0, d: 0 },
      none: { g: 0, w: 0, d: 0 },
    };
    let eqYes = 0, eqYesW = 0, eqNo = 0, eqNoW = 0;
    const lenMap = {
      "Short (<20 moves)": { g: 0, w: 0, d: 0 },
      "Medium (20-35 moves)": { g: 0, w: 0, d: 0 },
      "Long / Endgame (36+ moves)": { g: 0, w: 0, d: 0 },
    };
    const mvAll = [], mvWin = [], mvLoss = [];
    let lowTimeG = 0, lowTimeL = 0, toLoss = 0, toWin = 0;

    // Rating history by month
    const byMonth = {};
    // Openings
    const opMap = { white: {}, black: {} };
    // Usual moves
    const um = { white_first: {}, black_vs_e4: {}, black_vs_d4: {}, white_lines: {}, black_lines: {} };
    const addUm = (bucket, key, g) => {
      if (!key) return;
      const e = bucket[key] || (bucket[key] = { move: key, games: 0, wins: 0, draws: 0, losses: 0 });
      e.games += 1;
      if (g.outcome === "win") e.wins += 1;
      else if (g.outcome === "draw") e.draws += 1;
      else e.losses += 1;
    };

    // Time of day
    const todDefs = [
      ["Morning (6am-12pm)", (h) => h >= 6 && h < 12],
      ["Afternoon (12pm-6pm)", (h) => h >= 12 && h < 18],
      ["Evening (6pm-11pm)", (h) => h >= 18 && h < 23],
      ["Late Night (11pm-6am)", (h) => h >= 23 || h < 6],
    ];
    const todMap = todDefs.map(([w]) => ({ window: w, g: 0, w: 0, d: 0 }));

    // Opponent diff
    const diffDefs = [
      ["Much Lower (<-100)", (d) => d < -100],
      ["Slightly Lower (-100 to -26)", (d) => d >= -100 && d <= -26],
      ["Even (-25 to +25)", (d) => d >= -25 && d <= 25],
      ["Slightly Higher (+26 to +100)", (d) => d >= 26 && d <= 100],
      ["Much Higher (>+100)", (d) => d > 100],
    ];
    const diffMap = diffDefs.map(([b]) => ({ bucket: b, g: 0, w: 0, d: 0 }));

    // Tilt tracking (within 30 min = 1800s)
    const tiltBuckets = {
      "Fresh session": { g: 0, w: 0, d: 0 },
      "After 2+ wins": { g: 0, w: 0, d: 0 },
      "After 1 win": { g: 0, w: 0, d: 0 },
      "After 1 loss": { g: 0, w: 0, d: 0 },
      "After 2 losses": { g: 0, w: 0, d: 0 },
      "After 3+ losses": { g: 0, w: 0, d: 0 },
    };
    let prevEnd = 0, streak = 0; // positive = wins, negative = losses

    for (const g of sorted) {
      if (g.my_rating > peak) peak = g.my_rating;
      if (g.outcome === "win") {
        wins += 1;
        winReasons[g.end_reason] = (winReasons[g.end_reason] || 0) + 1;
        if (g.end_reason === "timeout") toWin += 1;
      } else if (g.outcome === "draw") {
        draws += 1;
        drawReasons[g.end_reason] = (drawReasons[g.end_reason] || 0) + 1;
      } else {
        losses += 1;
        lossReasons[g.end_reason] = (lossReasons[g.end_reason] || 0) + 1;
        if (g.end_reason === "timeout") toLoss += 1;
      }

      if (g.my_acc != null) {
        accAll.push(g.my_acc);
        if (g.outcome === "win") accWin.push(g.my_acc);
        else if (g.outcome === "loss") accLoss.push(g.my_acc);
      }

      const cs = colMap[g.color];
      cs.g += 1;
      if (g.outcome === "win") cs.w += 1;
      else if (g.outcome === "draw") cs.d += 1;
      else cs.l += 1;

      const ca = castleMap[g.castled];
      ca.g += 1;
      if (g.outcome === "win") ca.w += 1;
      else if (g.outcome === "draw") ca.d += 1;

      if (g.early_queen) { eqYes += 1; if (g.outcome === "win") eqYesW += 1; }
      else { eqNo += 1; if (g.outcome === "win") eqNoW += 1; }

      const lbKey = g.full_moves < 20 ? "Short (<20 moves)"
        : g.full_moves <= 35 ? "Medium (20-35 moves)" : "Long / Endgame (36+ moves)";
      const lb = lenMap[lbKey];
      lb.g += 1;
      if (g.outcome === "win") lb.w += 1;
      else if (g.outcome === "draw") lb.d += 1;

      mvAll.push(g.full_moves);
      if (g.outcome === "win") mvWin.push(g.full_moves);
      else if (g.outcome === "loss") mvLoss.push(g.full_moves);

      if (g.low_time) {
        lowTimeG += 1;
        if (g.outcome === "loss") lowTimeL += 1;
      }

      // Monthly rating history
      const mo = byMonth[g.month] || (byMonth[g.month] = { month: g.month, games: 0, end_rating: 0, max_rating: 0, sum_rating: 0, wins: 0 });
      mo.games += 1;
      mo.end_rating = g.my_rating;
      if (g.my_rating > mo.max_rating) mo.max_rating = g.my_rating;
      mo.sum_rating += g.my_rating;
      if (g.outcome === "win") mo.wins += 1;

      // Openings
      const opKey = g.opening;
      const om = opMap[g.color][opKey] || (opMap[g.color][opKey] = {
        name: g.opening, eco: g.eco, games: 0, wins: 0, losses: 0, draws: 0, movesSum: 0, toLoss: 0,
      });
      om.games += 1;
      if (g.outcome === "win") om.wins += 1;
      else if (g.outcome === "draw") om.draws += 1;
      else { om.losses += 1; if (g.end_reason === "timeout") om.toLoss += 1; }
      om.movesSum += g.full_moves;

      // Usual moves
      if (g.moves.length >= 1) {
        if (g.color === "white") {
          addUm(um.white_first, g.moves[0], g);
          if (g.moves.length >= 4) addUm(um.white_lines, `1. ${g.moves[0]} ${g.moves[1]} 2. ${g.moves[2]} ${g.moves[3]}`, g);
        } else {
          if (g.moves.length >= 2) {
            if (g.moves[0] === "e4") addUm(um.black_vs_e4, g.moves[1], g);
            else if (g.moves[0] === "d4") addUm(um.black_vs_d4, g.moves[1], g);
          }
          if (g.moves.length >= 4) addUm(um.black_lines, `1. ${g.moves[0]} ${g.moves[1]} 2. ${g.moves[2]} ${g.moves[3]}`, g);
        }
      }

      // Time of day
      for (let i = 0; i < todDefs.length; i++) {
        if (todDefs[i][1](g.hour)) {
          todMap[i].g += 1;
          if (g.outcome === "win") todMap[i].w += 1;
          else if (g.outcome === "draw") todMap[i].d += 1;
          break;
        }
      }

      // Opponent diff
      const diff = g.opp_rating - g.my_rating;
      for (let i = 0; i < diffDefs.length; i++) {
        if (diffDefs[i][1](diff)) {
          diffMap[i].g += 1;
          if (g.outcome === "win") diffMap[i].w += 1;
          else if (g.outcome === "draw") diffMap[i].d += 1;
          break;
        }
      }

      // Tilt
      let tState = "Fresh session";
      if (prevEnd > 0 && (g.end_time - prevEnd) <= 1800) {
        if (streak >= 2) tState = "After 2+ wins";
        else if (streak === 1) tState = "After 1 win";
        else if (streak === -1) tState = "After 1 loss";
        else if (streak === -2) tState = "After 2 losses";
        else if (streak <= -3) tState = "After 3+ losses";
      } else {
        streak = 0;
      }
      const tb = tiltBuckets[tState];
      tb.g += 1;
      if (g.outcome === "win") tb.w += 1;
      else if (g.outcome === "draw") tb.d += 1;

      if (g.outcome === "win") streak = streak > 0 ? streak + 1 : 1;
      else if (g.outcome === "loss") streak = streak < 0 ? streak - 1 : -1;
      else streak = 0;
      prevEnd = g.end_time;
    }

    const rec = sorted.slice(-100);
    const rW = rec.filter((g) => g.outcome === "win").length;
    const rD = rec.filter((g) => g.outcome === "draw").length;
    const rL = rec.length - rW - rD;

    const finalizeOpenings = (dict) => {
      const list = Object.values(dict).map((o) => ({
        name: o.name, eco: o.eco, games: o.games,
        wins: o.wins, losses: o.losses, draws: o.draws,
        win_rate: pct(o.wins, o.games),
        score_rate: pct(o.wins + 0.5 * o.draws, o.games),
        avg_moves: round1(o.movesSum / o.games),
        timeout_loss_pct: pct(o.toLoss, o.losses),
      }));
      const minQual = n >= 300 ? 6 : 3;
      const qual = list.filter((o) => o.games >= minQual);
      return {
        most_played: list.slice().sort((a, b) => b.games - a.games).slice(0, 35),
        best: qual.slice().sort((a, b) => b.score_rate - a.score_rate || b.games - a.games).slice(0, 25),
        worst: qual.slice().sort((a, b) => a.score_rate - b.score_rate || b.games - a.games).slice(0, 25),
      };
    };

    const finalizeUm = (dict) => Object.values(dict)
      .sort((a, b) => b.games - a.games)
      .slice(0, 12)
      .map((x) => ({
        ...x,
        win_rate: pct(x.wins, x.games),
        score_rate: pct(x.wins + 0.5 * x.draws, x.games),
      }));

    const sortReasons = (obj) => Object.fromEntries(Object.entries(obj).sort((a, b) => b[1] - a[1]));

    return {
      games: n,
      wins, losses, draws,
      win_rate: pct(wins, n),
      loss_rate: pct(losses, n),
      draw_rate: pct(draws, n),
      score_rate: pct(wins + 0.5 * draws, n),
      current_rating: sorted[n - 1].my_rating,
      peak_rating: peak,
      first_rating: sorted[0].my_rating,
      recent_100: { games: rec.length, wins: rW, losses: rL, draws: rD, win_rate: pct(rW, rec.length) },
      accuracy: {
        count: accAll.length,
        avg: accAll.length ? round1(avg(accAll)) : null,
        avg_win: accWin.length ? round1(avg(accWin)) : null,
        avg_loss: accLoss.length ? round1(avg(accLoss)) : null,
      },
      color_stats: {
        white: {
          games: colMap.white.g, wins: colMap.white.w, losses: colMap.white.l, draws: colMap.white.d,
          win_rate: pct(colMap.white.w, colMap.white.g),
          score_rate: pct(colMap.white.w + 0.5 * colMap.white.d, colMap.white.g),
        },
        black: {
          games: colMap.black.g, wins: colMap.black.w, losses: colMap.black.l, draws: colMap.black.d,
          win_rate: pct(colMap.black.w, colMap.black.g),
          score_rate: pct(colMap.black.w + 0.5 * colMap.black.d, colMap.black.g),
        },
      },
      win_reasons: sortReasons(winReasons),
      loss_reasons: sortReasons(lossReasons),
      draw_reasons: sortReasons(drawReasons),
      rating_history: Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month)).map((m) => ({
        month: m.month, games: m.games, end_rating: m.end_rating,
        max_rating: m.max_rating, avg_rating: Math.round(m.sum_rating / m.games),
        win_rate: pct(m.wins, m.games),
      })),
      openings: {
        white: finalizeOpenings(opMap.white),
        black: finalizeOpenings(opMap.black),
      },
      usual_moves: {
        white_first: finalizeUm(um.white_first),
        black_vs_e4: finalizeUm(um.black_vs_e4),
        black_vs_d4: finalizeUm(um.black_vs_d4),
        white_lines: finalizeUm(um.white_lines),
        black_lines: finalizeUm(um.black_lines),
      },
      castling: Object.fromEntries(Object.entries(castleMap).map(([k, v]) => [k, {
        games: v.g, pct: pct(v.g, n),
        win_rate: pct(v.w, v.g), score_rate: pct(v.w + 0.5 * v.d, v.g),
      }])),
      early_queen: {
        yes_games: eqYes, yes_pct: pct(eqYes, n),
        yes_win_rate: pct(eqYesW, eqYes), no_win_rate: pct(eqNoW, eqNo),
      },
      length_buckets: Object.fromEntries(Object.entries(lenMap).map(([k, v]) => [k, {
        games: v.g, pct: pct(v.g, n),
        win_rate: pct(v.w, v.g), score_rate: pct(v.w + 0.5 * v.d, v.g),
      }])),
      avg_moves: {
        all: round1(avg(mvAll)), win: round1(avg(mvWin)), loss: round1(avg(mvLoss)),
      },
      tilt: Object.entries(tiltBuckets).map(([state, v]) => ({
        state, games: v.g, win_rate: pct(v.w, v.g), score_rate: pct(v.w + 0.5 * v.d, v.g),
      })),
      time_of_day: todMap.map((t) => ({
        window: t.window, games: t.g, win_rate: pct(t.w, t.g), score_rate: pct(t.w + 0.5 * t.d, t.g),
      })),
      opponent_diff: diffMap.map((d) => ({
        bucket: d.bucket, games: d.g, win_rate: pct(d.w, d.g), score_rate: pct(d.w + 0.5 * d.d, d.g),
      })),
      time_trouble: {
        games_with_clock: n,
        low_time_games: lowTimeG,
        low_time_pct: pct(lowTimeG, n),
        low_time_loss_rate: pct(lowTimeL, lowTimeG),
        timeout_loss_pct: pct(toLoss, losses),
        timeout_win_pct: pct(toWin, wins),
      },
    };
  }

  function buildActivity(games) {
    const tz = (Intl && Intl.DateTimeFormat && Intl.DateTimeFormat().resolvedOptions().timeZone) || "Local";
    const mkFmt = (list) => {
      const cells = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ g: 0, pts: 0 })));
      const byWd = Array.from({ length: 7 }, () => ({ g: 0, pts: 0 }));
      const byHr = Array.from({ length: 24 }, () => ({ g: 0, pts: 0 }));
      let totPts = 0;
      for (const g of list) {
        const p = scorePts(g);
        cells[g.weekday][g.hour].g += 1;
        cells[g.weekday][g.hour].pts += p;
        byWd[g.weekday].g += 1; byWd[g.weekday].pts += p;
        byHr[g.hour].g += 1; byHr[g.hour].pts += p;
        totPts += p;
      }
      return {
        cells: cells.map((row) => row.map((c) => ({ g: c.g, r: c.g ? pct(c.pts, c.g) : null }))),
        by_weekday: byWd.map((c) => ({ g: c.g, r: c.g ? pct(c.pts, c.g) : 0 })),
        by_hour: byHr.map((c) => ({ g: c.g, r: c.g ? pct(c.pts, c.g) : 0 })),
        total_games: list.length,
        overall_rate: pct(totPts, list.length),
      };
    };
    return {
      tz,
      generated_at: new Date().toISOString(),
      weekday_labels: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      formats: {
        overall: mkFmt(games),
        rapid: mkFmt(games.filter((g) => g.tc === "rapid")),
        blitz: mkFmt(games.filter((g) => g.tc === "blitz")),
        bullet: mkFmt(games.filter((g) => g.tc === "bullet")),
      },
    };
  }

  function buildHighlights(games) {
    const wins = games.filter((g) => g.outcome === "win" && g.moves.length >= 12);
    const seen = new Set();
    const out = [];
    const push = (g, category, catLabel, badge, headline, story) => {
      if (!g || seen.has(g.url)) return false;
      seen.add(g.url);
      out.push({
        id: out.length + 1,
        category, cat_label: catLabel, badge, headline, story,
        tc: g.tc, color: g.color, year: g.year, date: g.date,
        opening: g.opening, eco: g.eco,
        my_rating: g.my_rating, opponent: g.opponent, opp_rating: g.opp_rating,
        rating_diff: g.opp_rating - g.my_rating,
        my_acc: g.my_acc, opp_acc: g.opp_acc,
        end_reason: g.end_reason, full_moves: g.full_moves,
        key_ply: Math.max(1, g.moves.length - 2),
        url: g.url, moves: g.moves,
      });
      return true;
    };

    // 1. Giant Slayers
    wins.slice().sort((a, b) => (b.opp_rating - b.my_rating) - (a.opp_rating - a.my_rating)).slice(0, 6)
      .forEach((g) => {
        const d = g.opp_rating - g.my_rating;
        if (d > 20) push(g, "giants", "🏆 Giant Slayer", `+${d} Upset`,
          `Defeated ${g.opponent} (${g.opp_rating}) as a ${g.my_rating}`,
          `A +${d} Elo upset in ${g.tc} (${g.opening}), winning by ${g.end_reason} in ${g.full_moves} moves.`);
      });

    // 2. Masterpieces (highest accuracy)
    wins.filter((g) => g.my_acc != null && g.full_moves >= 18)
      .sort((a, b) => b.my_acc - a.my_acc).slice(0, 6)
      .forEach((g) => push(g, "masterpieces", "💎 Masterpiece", `${g.my_acc}% Acc`,
        `${g.my_acc}% Accuracy Clinic vs ${g.opponent}`,
        `Near-flawless ${g.tc} win in the ${g.opening} (${g.full_moves} moves).`));

    // 3. Miniatures (fastest checkmates)
    wins.filter((g) => g.end_reason === "checkmated" && g.full_moves <= 24)
      .sort((a, b) => a.full_moves - b.full_moves).slice(0, 5)
      .forEach((g) => push(g, "miniatures", "⚡ Miniature", `Mate in ${g.full_moves}`,
        `${g.full_moves}-Move Checkmate vs ${g.opponent}`,
        `Fast tactical knockout in the ${g.opening} (${g.date}).`));

    // 4. Endgame Grinds (longest wins)
    wins.filter((g) => g.full_moves >= 50)
      .sort((a, b) => b.full_moves - a.full_moves).slice(0, 5)
      .forEach((g) => push(g, "endgames", "♟️ Endgame Grind", `${g.full_moves} Moves`,
        `${g.full_moves}-Move Marathon Win vs ${g.opponent}`,
        `Outlasted ${g.opponent} (${g.opp_rating}) in a grueling ${g.full_moves}-move ${g.tc} battle.`));

    // 5. Through the years (best win per year)
    const years = [...new Set(wins.map((g) => g.year))].sort();
    for (const y of years) {
      const cand = wins.filter((g) => g.year === y && !seen.has(g.url))
        .sort((a, b) => (b.opp_rating + (b.my_acc || 0) * 2) - (a.opp_rating + (a.my_acc || 0) * 2))[0];
      if (cand) push(cand, "yearly", "📅 Through the Years", String(y),
        `${y} Signature Win vs ${cand.opponent} (${cand.opp_rating})`,
        `Standout ${cand.tc} victory from ${y} in the ${cand.opening}.`);
    }

    return { count: out.length, games: out };
  }

  function buildGhosts(games, username) {
    const years = [...new Set(games.map((g) => g.year))].sort((a, b) => a - b);
    if (!years.length) return [];
    // Pick up to 4 distinct years (earliest, middle, peak-rating year, latest)
    const byYear = {};
    games.forEach((g) => { (byYear[g.year] = byYear[g.year] || []).push(g); });
    const peakYear = years.slice().sort((a, b) => {
      const pa = Math.max(...byYear[a].map((x) => x.my_rating));
      const pb = Math.max(...byYear[b].map((x) => x.my_rating));
      return pb - pa;
    })[0];

    const picked = new Set();
    if (years.length <= 4) years.forEach((y) => picked.add(y));
    else {
      picked.add(years[0]);
      picked.add(years[Math.floor(years.length / 2)]);
      picked.add(peakYear);
      picked.add(years[years.length - 1]);
    }
    const chosenYears = [...picked].sort((a, b) => a - b);

    return chosenYears.map((y) => {
      const list = byYear[y];
      const rating = Math.round(avg(list.map((g) => g.my_rating)));
      const peak = Math.max(...list.map((g) => g.my_rating));
      const w = list.filter((g) => g.outcome === "win").length;
      const d = list.filter((g) => g.outcome === "draw").length;
      const l = list.length - w - d;

      // Build deep opening/early-middlegame book (up to 600 positions, 40 plies from up
      // to 500 games of this year) so the ghost replays the player's OWN moves for more
      // of each game — stronger move-level mimicry before the engine takes over.
      const bookCounts = {};
      const sample = list.slice(-500);
      for (const g of sample) {
        try {
          const board = new MiniChess();
          const maxPly = Math.min(40, g.moves.length);
          for (let ply = 0; ply < maxPly; ply++) {
            const isMine = (ply % 2 === 0 && g.color === "white") || (ply % 2 === 1 && g.color === "black");
            const key = Bots.bookKey(board.fen());
            const mv = board.moveSan(g.moves[ply]);
            if (!mv) break;
            if (isMine) {
              const uci = mv.fromName + mv.toName + (mv.promotion || "");
              bookCounts[key] = bookCounts[key] || {};
              bookCounts[key][uci] = (bookCounts[key][uci] || 0) + 1;
            }
          }
        } catch (e) { /* skip malformed game */ }
      }
      const bookEntries = Object.entries(bookCounts)
        .map(([k, mvs]) => [k, Object.fromEntries(Object.entries(mvs).sort((a, b) => b[1] - a[1]).slice(0, 4))])
        .sort((a, b) => {
          const sa = Object.values(a[1]).reduce((x, y) => x + y, 0);
          const sb = Object.values(b[1]).reduce((x, y) => x + y, 0);
          return sb - sa;
        })
        .slice(0, 600);
      const book = Object.fromEntries(bookEntries);
      const style = Bots.extractStyle ? Bots.extractStyle(list) : undefined;

      const opCounts = {};
      list.forEach((g) => { opCounts[g.opening] = (opCounts[g.opening] || 0) + 1; });
      const topOps = Object.entries(opCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);

      const isPeak = y === peakYear && chosenYears.length > 1;
      const name = isPeak ? `Peak ${y} ${username}` : `${y} ${username}`;
      return {
        id: `${username.toLowerCase()}_${y}`,
        username: `${username.toLowerCase()}_${y}`,
        display: name,
        name,
        year: y,
        era: isPeak ? `Peak Form (${peak} max)` : `${y} Archive`,
        tagline: `${list.length.toLocaleString()} games played • ${pct(w + 0.5 * d, list.length)}% score rate.`,
        flag: "👻",
        rating,
        gamesUsed: list.length,
        record: { w, d, l },
        topOpenings: topOps,
        bookPositions: bookEntries.length,
        params: Bots.paramsForRating(rating),
        style,
        book,
      };
    });
  }

  function buildBrillianceMates(games) {
    // Mine checkmate victories for interactive Mate-in-1 / Mate-finish puzzles (100% browser-verified!)
    const mates = games
      .filter((g) => g.outcome === "win" && g.end_reason === "checkmated" && g.moves.length >= 10 && g.moves.length <= 90)
      .sort((a, b) => b.opp_rating - a.opp_rating);

    const out = [];
    for (const g of mates) {
      if (out.length >= 24) break;
      try {
        const board = new MiniChess();
        for (let i = 0; i < g.moves.length - 1; i++) {
          if (!board.moveSan(g.moves[i])) throw new Error("bad move");
        }
        const expectedTurn = g.color === "white" ? "w" : "b";
        if (board.turn() !== expectedTurn) continue;
        const fenBefore = board.fen();
        const lastSan = g.moves[g.moves.length - 1];
        const mv = board.moveSan(lastSan);
        if (!mv || !board.isCheckmate()) continue;

        const uci = mv.fromName + mv.toName + (mv.promotion || "");
        const motif = lastSan.startsWith("Q") ? "Queen Checkmate"
          : lastSan.startsWith("R") ? "Rook / Back-Rank Mate"
          : lastSan.startsWith("N") ? "Knight Checkmate"
          : lastSan.startsWith("B") ? "Bishop Checkmate"
          : "Pawn / Discovery Mate";

        out.push({
          id: out.length + 1,
          fen: fenBefore,
          color: g.color,
          best_uci: uci,
          best_san: mv.san,
          pv_san: [mv.san],
          motif,
          eval_str: "Mate #1",
          headline: `Find the Checkmate vs ${g.opponent} (${g.opp_rating})`,
          story: `You checkmated ${g.opponent} on move ${g.full_moves} in this ${g.tc} game (${g.opening}). Spot the winning blow!`,
          opponent: g.opponent,
          opp_rating: g.opp_rating,
          my_rating: g.my_rating,
          tc: g.tc,
          year: g.year,
          date: g.date,
          opening: g.opening,
          move_number: g.full_moves,
          url: g.url,
        });
      } catch (e) { /* skip */ }
    }
    return out;
  }

  function sqToIdx(sq) {
    const f = sq.charCodeAt(0) - 97;
    const r = parseInt(sq[1], 10) - 1;
    if (f < 0 || f > 7 || r < 0 || r > 7) return -1;
    return r * 8 + f;
  }
  function idxToSq(idx) {
    return String.fromCharCode(97 + (idx % 8)) + String(Math.floor(idx / 8) + 1);
  }
  function findKingSq(fen, colorChar) {
    const target = colorChar === "w" ? "K" : "k";
    const rows = fen.split(" ")[0].split("/");
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (ch >= "1" && ch <= "8") c += parseInt(ch, 10);
        else {
          if (ch === target) return (7 - r) * 8 + c;
          c += 1;
        }
      }
    }
    return -1;
  }

  function buildDna(games) {
    const mateDel = new Array(64).fill(0);
    const mateSuf = new Array(64).fill(0);
    const caps = new Array(64).fill(0);
    const blunders = new Array(64).fill(0);
    const mateByPiece = {};
    const capByPiece = {};
    let totalMateDel = 0, totalMateSuf = 0;

    // Sample up to 350 games for spatial capture heatmap & checkmates
    const step = Math.max(1, Math.floor(games.length / 350));
    let sampled = 0;
    for (let gi = 0; gi < games.length; gi++) {
      const g = games[gi];
      const isMateGame = g.end_reason === "checkmated";
      const doSample = (gi % step === 0);
      if (!isMateGame && !doSample) continue;
      if (doSample) sampled += 1;

      // Fast SAN scan for captures and checkmate piece
      const myStart = g.color === "white" ? 0 : 1;
      if (doSample) {
        for (let i = myStart; i < g.moves.length; i += 2) {
          const s = g.moves[i];
          if (s.includes("x")) {
            const m = s.match(/x([a-h][1-8])/);
            if (m) {
              const idx = sqToIdx(m[1]);
              if (idx >= 0) caps[idx] += 1;
            }
            const pc = /^[KQRBN]/.test(s) ? s[0] : "P";
            capByPiece[pc] = (capByPiece[pc] || 0) + 1;
          }
        }
      }

      if (isMateGame && g.moves.length >= 2) {
        const lastSan = g.moves[g.moves.length - 1];
        if (g.outcome === "win") {
          totalMateDel += 1;
          const pc = /^[KQRBN]/.test(lastSan) ? lastSan[0] : "P";
          mateByPiece[pc] = (mateByPiece[pc] || 0) + 1;
        } else if (g.outcome === "loss") {
          totalMateSuf += 1;
        }
        // Replay mate games (cap at 300 for speed) to locate exact king square
        if (totalMateDel + totalMateSuf <= 300) {
          try {
            const b = new MiniChess();
            for (const s of g.moves) { if (!b.moveSan(s)) break; }
            const loserChar = g.outcome === "win" ? (g.color === "white" ? "b" : "w") : (g.color === "white" ? "w" : "b");
            const kIdx = findKingSq(b.fen(), loserChar);
            if (kIdx >= 0) {
              if (g.outcome === "win") mateDel[kIdx] += 1;
              else if (g.outcome === "loss") mateSuf[kIdx] += 1;
            }
          } catch (e) { /* skip */ }
        }
      }
    }

    const topOf = (arr) => {
      let bestI = 0;
      for (let i = 1; i < arr.length; i++) if (arr[i] > arr[bestI]) bestI = i;
      return { square: idxToSq(bestI), count: arr[bestI] };
    };

    const radarFor = (list) => {
      const n = list.length || 1;
      const castled = list.filter((g) => g.castled !== "none").length;
      const longG = list.filter((g) => g.full_moves >= 36);
      const longScore = longG.length ? pct(longG.reduce((s, g) => s + scorePts(g), 0), longG.length) : 50;
      const shortMates = list.filter((g) => g.outcome === "win" && g.end_reason === "checkmated").length;
      const wins = list.filter((g) => g.outcome === "win").length || 1;
      const losses = list.filter((g) => g.outcome === "loss").length || 1;
      const toLosses = list.filter((g) => g.outcome === "loss" && g.end_reason === "timeout").length;
      const accs = list.filter((g) => g.my_acc != null).map((g) => g.my_acc);
      const avgAcc = accs.length ? avg(accs) : 70;
      // Opening diversity / score
      const clamp = (v) => Math.max(15, Math.min(99, Math.round(v)));
      return {
        games: list.length,
        axes: [
          { key: "opening", label: "Opening Prep", value: clamp(avgAcc) },
          { key: "tactics", label: "Tactical Sharpness", value: clamp(42 + (shortMates / wins) * 140) },
          { key: "endgame", label: "Endgame Grit", value: clamp(longScore * 1.35) },
          { key: "king_safety", label: "King Safety", value: clamp((castled / n) * 105) },
          { key: "clock", label: "Clock Discipline", value: clamp(95 - (toLosses / losses) * 120) },
          { key: "resilience", label: "Win Consistency", value: clamp(pct(list.reduce((s, g) => s + scorePts(g), 0), n) * 1.45) },
        ],
      };
    };

    const radar = { all: radarFor(games) };
    const years = [...new Set(games.map((g) => g.year))].sort();
    for (const y of years) radar[String(y)] = radarFor(games.filter((g) => g.year === y));

    const sortDesc = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));

    return {
      sampled_games: sampled,
      total_mates_delivered: totalMateDel,
      total_mates_suffered: totalMateSuf,
      heatmaps: {
        mate_delivered: mateDel,
        mate_suffered: mateSuf,
        captures_made: caps,
        blunder_squares: blunders,
      },
      highlights: {
        top_mate_sq: topOf(mateDel),
        top_mated_sq: topOf(mateSuf),
        top_capture_sq: topOf(caps),
        top_blunder_sq: { square: "—", count: 0 },
      },
      pieces: {
        mate_by_piece: sortDesc(mateByPiece),
        captures_by_piece: sortDesc(capByPiece),
      },
      radar,
    };
  }

  function buildRivals(games) {
    const byOpp = {};
    for (const g of games) {
      const k = g.opponent.toLowerCase();
      let e = byOpp[k];
      if (!e) {
        e = byOpp[k] = {
          opponent: g.opponent, games: 0, w: 0, d: 0, l: 0,
          oppSum: 0, ops: {}, tcs: {}, first_date: g.date, last_date: g.date, sample_game: g,
        };
      }
      e.games += 1;
      if (g.outcome === "win") e.w += 1;
      else if (g.outcome === "draw") e.d += 1;
      else e.l += 1;
      e.oppSum += g.opp_rating;
      e.ops[g.opening] = (e.ops[g.opening] || 0) + 1;
      e.tcs[g.tc] = (e.tcs[g.tc] || 0) + 1;
      if (g.date < e.first_date) e.first_date = g.date;
      if (g.date >= e.last_date) { e.last_date = g.date; if (g.moves.length >= 6) e.sample_game = g; }
    }

    const packSample = (g) => ({
      date: g.date, tc: g.tc, color: g.color, my_rating: g.my_rating, opp_rating: g.opp_rating,
      opening: g.opening, outcome: g.outcome, end_reason: g.end_reason, url: g.url, moves: g.moves,
    });

    const allOpps = Object.values(byOpp);
    const repeat = allOpps.filter((e) => e.games >= 2);
    const fmtRow = (e) => ({
      opponent: e.opponent, games: e.games, w: e.w, d: e.d, l: e.l,
      score_rate: pct(e.w + 0.5 * e.d, e.games),
      avg_opp_rating: Math.round(e.oppSum / e.games),
      top_tc: Object.entries(e.tcs).sort((a, b) => b[1] - a[1])[0][0],
      top_opening: Object.entries(e.ops).sort((a, b) => b[1] - a[1])[0][0],
      first_date: e.first_date, last_date: e.last_date,
      sample_game: packSample(e.sample_game),
    });

    const minRival = repeat.filter((e) => e.games >= 3).length >= 5 ? 3 : 2;
    const qual = repeat.filter((e) => e.games >= minRival).map(fmtRow);

    const scalps = games
      .filter((g) => g.outcome === "win" && g.moves.length >= 6)
      .sort((a, b) => b.opp_rating - a.opp_rating)
      .slice(0, 20)
      .map((g) => ({
        opponent: g.opponent, opp_rating: g.opp_rating, my_rating: g.my_rating,
        diff: g.opp_rating - g.my_rating, tc: g.tc, opening: g.opening, date: g.date,
        sample_game: packSample(g),
      }));

    return {
      unique_opponents: allOpps.length,
      repeat_opponents: repeat.length,
      most_played: repeat.slice().sort((a, b) => b.games - a.games).slice(0, 20).map(fmtRow),
      nemeses: qual.slice().sort((a, b) => a.score_rate - b.score_rate || b.games - a.games).slice(0, 20),
      favorites: qual.slice().sort((a, b) => b.score_rate - a.score_rate || b.games - a.games).slice(0, 20),
      scalps,
    };
  }

  function buildWrapped(games) {
    const years = [...new Set(games.map((g) => String(g.year)))].sort();
    const mkPeriod = (list, label) => {
      const sorted = list.slice().sort((a, b) => a.end_time - b.end_time);
      const n = sorted.length || 1;
      let w = 0, d = 0, l = 0, mates = 0, totalMoves = 0;
      const fmts = { rapid: 0, blitz: 0, bullet: 0 };
      const peaks = { rapid: 0, blitz: 0, bullet: 0 };
      let rapidStart = null, rapidEnd = null;
      let curW = 0, maxW = 0, curL = 0, maxL = 0;
      const byDay = {}, byMonth = {};
      const opsW = {}, opsB = {};
      const accs = [];

      for (const g of sorted) {
        fmts[g.tc] += 1;
        if (g.my_rating > peaks[g.tc]) peaks[g.tc] = g.my_rating;
        if (g.tc === "rapid") { if (rapidStart == null) rapidStart = g.my_rating; rapidEnd = g.my_rating; }
        totalMoves += g.full_moves;
        if (g.my_acc != null) accs.push(g.my_acc);
        if (g.outcome === "win") {
          w += 1; curW += 1; curL = 0; if (curW > maxW) maxW = curW;
          if (g.end_reason === "checkmated") mates += 1;
        } else if (g.outcome === "draw") {
          d += 1; curW = 0; curL = 0;
        } else {
          l += 1; curL += 1; curW = 0; if (curL > maxL) maxL = curL;
        }
        const dm = byDay[g.date] || (byDay[g.date] = { date: g.date, games: 0, wins: 0, pts: 0 });
        dm.games += 1; if (g.outcome === "win") dm.wins += 1; dm.pts += scorePts(g);
        byMonth[g.month] = (byMonth[g.month] || 0) + 1;

        const om = (g.color === "white" ? opsW : opsB);
        const oe = om[g.opening] || (om[g.opening] = { name: g.opening, games: 0, pts: 0 });
        oe.games += 1; oe.pts += scorePts(g);
      }

      const bestDay = Object.values(byDay)
        .filter((x) => x.games >= 3)
        .sort((a, b) => (b.pts / b.games) - (a.pts / a.games) || b.games - a.games)[0] || null;
      const topMo = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0] || ["—", 0];
      const topOp = (m) => {
        const e = Object.values(m).sort((a, b) => b.games - a.games)[0];
        return e ? { name: e.name, games: e.games, score_rate: pct(e.pts, e.games) } : null;
      };
      const estHours = round1((fmts.rapid * 14 + fmts.blitz * 6 + fmts.bullet * 2) / 60);
      const sig = sorted.filter((g) => g.outcome === "win" && g.moves.length >= 8)
        .sort((a, b) => (b.opp_rating + (b.my_acc || 0) * 2) - (a.opp_rating + (a.my_acc || 0) * 2))[0] || sorted[0];

      return {
        label, games: sorted.length, w, d, l,
        score_rate: pct(w + 0.5 * d, n),
        formats: fmts, peaks, rapid_start: rapidStart, rapid_end: rapidEnd,
        longest_win_streak: maxW, longest_loss_streak: maxL,
        best_day: bestDay ? { date: bestDay.date, games: bestDay.games, wins: bestDay.wins, score_rate: pct(bestDay.pts, bestDay.games) } : null,
        most_active_month: { month: topMo[0], games: topMo[1] },
        top_white_opening: topOp(opsW),
        top_black_opening: topOp(opsB),
        avg_acc: accs.length ? round1(avg(accs)) : null,
        checkmates_delivered: mates,
        total_moves: totalMoves,
        est_hours: estHours,
        signature_game: {
          date: sig.date, tc: sig.tc, color: sig.color, my_rating: sig.my_rating,
          opponent: sig.opponent, opp_rating: sig.opp_rating, opening: sig.opening,
          my_acc: sig.my_acc, url: sig.url, moves: sig.moves,
        },
      };
    };

    const periods = { all: mkPeriod(games, `${years[0] || ""}–${years[years.length - 1] || ""} All-Time`) };
    for (const y of years) periods[y] = mkPeriod(games.filter((g) => String(g.year) === y), `${y} Season`);
    return { years, periods };
  }

  function buildBrowserPuzzles(brilliance) {
    return (brilliance || []).map((b, i) => ({
      id: i + 1,
      browser_puzzle: true,
      fen: b.fen,
      color: b.color,
      best_uci: b.best_uci,
      best_san: b.best_san,
      played_uci: b.best_uci,
      played_san: b.best_san,
      pv_san: b.pv_san || [b.best_san],
      motif: b.motif || "Checkmate Finish",
      phase: (b.move_number || 0) <= 12 ? "opening" : (b.move_number || 0) >= 35 ? "endgame" : "middlegame",
      tc: b.tc || "rapid",
      opening: b.opening || "",
      opponent: b.opponent || "opponent",
      opp_rating: b.opp_rating || 0,
      my_rating: b.my_rating || 0,
      date: b.date || "",
      outcome: "win",
      cp_before: 0,
      mate_before: 1,
      cp_after: 0,
      cp_loss: 0,
      move_number: b.move_number || 0,
      url: b.url || "",
      headline: b.headline || "",
    }));
  }

  function emptyStockfish(puzzles) {
    const list = Array.isArray(puzzles) ? puzzles : [];
    const motifsFor = (tc) => {
      const m = {};
      for (const p of list) {
        if (tc !== "overall" && p.tc !== tc) continue;
        m[p.motif] = (m[p.motif] || 0) + 1;
      }
      return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
    };
    const zf = (tc) => ({
      games_analyzed: 0, moves_analyzed: 0, acpl: "—",
      blunders_per_game: "—", mistakes_per_game: "—", inaccuracies_per_game: "—",
      move_quality: {
        best: { pct: 0 }, good: { pct: 0 }, inaccuracy: { pct: 0 }, mistake: { pct: 0 }, blunder: { pct: 0 },
      },
      phase_acpl: { opening: 0, middlegame: 0, endgame: 0 },
      phase_blunder_rate: { opening: 0, middlegame: 0, endgame: 0 },
      motifs: motifsFor(tc),
    });
    return {
      engine: "Browser Mode (No local Stockfish)",
      depth: 0,
      browser_mode: true,
      generated_at: new Date().toISOString(),
      total_games_analyzed: 0,
      formats: { overall: zf("overall"), rapid: zf("rapid"), blitz: zf("blitz"), bullet: zf("bullet") },
      puzzles: list,
    };
  }

  async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  async function loadUserProfile(rawUsername, monthsLimit, onProgress, platform) {
    if (platform === "lichess") return loadLichessProfile(rawUsername, monthsLimit, onProgress);
    const username = String(rawUsername || "").trim();
    if (!username) throw new Error("Please enter a Chess.com username.");
    const uLower = username.toLowerCase();
    const prog = (p, msg) => { if (onProgress) onProgress(p, msg); };

    prog(5, `Looking up @${username} on Chess.com…`);
    let profile;
    try {
      profile = await fetchJson(`${API}/player/${encodeURIComponent(uLower)}`);
    } catch (e) {
      throw new Error(`Could not find Chess.com user "${username}". Check the spelling and try again.`);
    }

    prog(12, `Fetching archive index for @${profile.username || username}…`);
    const archData = await fetchJson(`${API}/player/${encodeURIComponent(uLower)}/games/archives`);
    let archives = (archData && archData.archives) || [];
    if (!archives.length) throw new Error(`@${username} has no public Chess.com game archives.`);

    if (monthsLimit && monthsLimit > 0 && archives.length > monthsLimit) {
      archives = archives.slice(-monthsLimit);
    }

    const rawGames = [];
    let done = 0;
    const total = archives.length;
    const concurrency = 4;
    let cursor = 0;

    async function worker() {
      while (cursor < total) {
        const idx = cursor++;
        try {
          const data = await fetchJson(archives[idx]);
          if (data && Array.isArray(data.games)) {
            for (const g of data.games) rawGames.push(g);
          }
        } catch (e) { /* skip single failed month */ }
        done += 1;
        const pctVal = 15 + Math.round((done / total) * 65);
        prog(pctVal, `Fetched ${done}/${total} months (${rawGames.length.toLocaleString()} raw games)…`);
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));

    prog(84, `Parsing ${rawGames.length.toLocaleString()} games in your browser…`);
    await new Promise((r) => setTimeout(r, 20)); // yield to paint progress

    const games = [];
    for (const rg of rawGames) {
      const pg = parseGame(rg, uLower);
      if (pg) games.push(pg);
    }
    if (!games.length) {
      throw new Error(`No standard Rapid, Blitz, or Bullet games found for @${username} in that timeframe.`);
    }

    prog(90, `Building stats, openings, rivals, DNA & Ghost Bots for ${games.length.toLocaleString()} games…`);
    await new Promise((r) => setTimeout(r, 20));

    const canonUser = profile.username || username;
    const full = {
      username: canonUser,
      generated_at: new Date().toISOString(),
      platform: "chesscom",
      profile: {
        username: canonUser,
        name: profile.name || canonUser,
        avatar: profile.avatar || "",
        url: profile.url || `https://www.chess.com/member/${canonUser}`,
      },
      total_raw_games: rawGames.length,
      total_standard_3formats: games.length,
      formats: {
        overall: analyzeFormat(games),
        rapid: analyzeFormat(games.filter((g) => g.tc === "rapid")),
        blitz: analyzeFormat(games.filter((g) => g.tc === "blitz")),
        bullet: analyzeFormat(games.filter((g) => g.tc === "bullet")),
      },
    };

    // Fetch official live current/peak ratings (covers games outside the selected window or recent unarchived updates).
    try {
      const liveStats = await fetchJson(`${API}/player/${encodeURIComponent(uLower)}/stats`);
      if (liveStats) {
        for (const fmt of ["rapid", "blitz", "bullet"]) {
          const s = liveStats[`chess_${fmt}`];
          if (!s) continue;
          if (s.last && typeof s.last.rating === "number") {
            full.formats[fmt].current_rating = s.last.rating;
          }
          if (s.best && typeof s.best.rating === "number") {
            full.formats[fmt].peak_rating = Math.max(full.formats[fmt].peak_rating || 0, s.best.rating);
          }
        }
      }
    } catch (e) { /* best effort — fall back to archive-derived ratings */ }

    const highlights = buildHighlights(games);
    const activity = buildActivity(games);
    const brilliance = buildBrillianceMates(games);
    const stockfish = emptyStockfish(buildBrowserPuzzles(brilliance));
    const extras = {
      ghosts: buildGhosts(games, canonUser),
      brilliance,
      dna: buildDna(games),
      rivals: buildRivals(games),
      wrapped: buildWrapped(games),
    };

    prog(100, `Loaded ${games.length.toLocaleString()} games for @${canonUser}!`);
    return {
      username: canonUser,
      isDefault: false,
      platform: "chesscom",
      data: { full, stockfish, highlights },
      activity,
      extras,
    };
  }

  /* ============================================================
     Lichess support — maps lichess public API to the same bundle
     shape the rest of the app consumes (see parseGame above).
     ============================================================ */
  const LICHESS = "https://lichess.org";

  function mapLichessStatus(st) {
    if (st === "mate") return "checkmated";
    if (st === "resign") return "resigned";
    if (st === "outoftime" || st === "timeout") return "timeout";
    if (st === "stalemate") return "stalemate";
    if (st === "draw") return "agreed";
    return st || "unknown";
  }

  function parseLichessGame(raw, userLower) {
    if (!raw || raw.variant !== "standard") return null;
    let tc = raw.speed;
    if (tc === "ultraBullet") tc = "bullet";
    if (tc !== "rapid" && tc !== "blitz" && tc !== "bullet") return null; // skip classical/correspondence
    // skip non-games (no real result): aborted / never-started / in-progress
    if (raw.status === "aborted" || raw.status === "noStart" || raw.status === "created" || raw.status === "started") return null;

    const pw = (raw.players && raw.players.white) || {};
    const pb = (raw.players && raw.players.black) || {};
    const wName = (pw.user && pw.user.name) || (pw.aiLevel ? "Stockfish level " + pw.aiLevel : "");
    const bName = (pb.user && pb.user.name) || (pb.aiLevel ? "Stockfish level " + pb.aiLevel : "");
    const isWhite = wName.toLowerCase() === userLower;
    if (!isWhite && bName.toLowerCase() !== userLower) return null;

    const me = isWhite ? pw : pb;
    const opp = isWhite ? pb : pw;
    const myColor = isWhite ? "white" : "black";

    let outcome, endReason;
    const st = raw.status;
    if (st === "draw" || st === "stalemate" || !raw.winner) {
      outcome = "draw";
      endReason = st === "stalemate" ? "stalemate" : "agreed";
    } else if (raw.winner === myColor) {
      outcome = "win";
      endReason = mapLichessStatus(st);
    } else {
      outcome = "loss";
      endReason = mapLichessStatus(st);
    }

    const moves = (raw.moves || "").trim() ? raw.moves.trim().split(/\s+/) : [];
    const fullMoves = Math.ceil(moves.length / 2);
    const eco = (raw.opening && raw.opening.eco) || "—";
    const opening = (raw.opening && raw.opening.name) || "Unknown Opening";

    const endMs = raw.lastMoveAt || raw.createdAt || 0;
    const endTime = Math.floor(endMs / 1000);
    const dt = new Date(endMs);
    const year = dt.getFullYear();
    const month = `${year}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
    const date = `${month}-${String(dt.getDate()).padStart(2, "0")}`;
    const hour = dt.getHours();
    const weekday = (dt.getDay() + 6) % 7;

    let castled = "none";
    let earlyQueen = false;
    for (let i = isWhite ? 0 : 1; i < moves.length; i += 2) {
      const mv = moves[i];
      if (castled === "none") {
        if (mv === "O-O" || mv === "O-O+" || mv === "O-O#") castled = "kingside";
        else if (mv === "O-O-O" || mv === "O-O-O+" || mv === "O-O-O#") castled = "queenside";
      }
      if (i < 12 && mv && mv.startsWith("Q")) earlyQueen = true;
    }

    return {
      tc,
      color: myColor,
      outcome,
      end_reason: endReason,
      my_rating: me.rating || 0,
      opp_rating: opp.rating || 0,
      opponent: (isWhite ? bName : wName) || "unknown",
      end_time: endTime,
      year, month, date, hour, weekday,
      eco,
      opening,
      my_acc: null,
      opp_acc: null,
      url: `${LICHESS}/${raw.id || ""}`,
      moves,
      full_moves: fullMoves,
      low_time: false, // lichess export carries no clock plies here
      castled,
      early_queen: earlyQueen,
    };
  }

  async function loadLichessProfile(rawUsername, monthsLimit, onProgress) {
    const username = String(rawUsername || "").trim().replace(/^@/, "");
    if (!username) throw new Error("Please enter a Lichess username.");
    const uLower = username.toLowerCase();
    const prog = (p, msg) => { if (onProgress) onProgress(p, msg); };

    prog(5, `Looking up @${username} on Lichess…`);
    let profile;
    try {
      const res = await fetch(`${LICHESS}/api/user/${encodeURIComponent(uLower)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      profile = await res.json();
    } catch (e) {
      throw new Error(`Could not find Lichess user "${username}". Check the spelling and try again.`);
    }
    if (profile && (profile.disabled || profile.closed)) {
      throw new Error(`The Lichess account "${username}" is closed.`);
    }

    // months → a "since" cutoff (ms); cap total downloaded games for browser speed.
    const maxGames = 3000;
    const since = (monthsLimit && monthsLimit > 0) ? (Date.now() - monthsLimit * 31 * 86400000) : null;
    const params = [
      `max=${maxGames}`, "rated=true", "perfType=bullet,blitz,rapid",
      "opening=true", "moves=true", "clocks=false", "evals=false", "sort=dateDesc",
    ];
    if (since) params.push(`since=${since}`);
    const url = `${LICHESS}/api/games/user/${encodeURIComponent(uLower)}?${params.join("&")}`;

    prog(14, `Streaming @${profile.username || username}'s games from Lichess…`);
    let text;
    try {
      const res = await fetch(url, { headers: { Accept: "application/x-ndjson" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      text = await res.text();
    } catch (e) {
      throw new Error(`Could not download games for "${username}" from Lichess (${e.message}).`);
    }

    prog(70, `Parsing games in your browser…`);
    await new Promise((r) => setTimeout(r, 20));

    const lines = text.split("\n");
    const games = [];
    let rawCount = 0;
    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      rawCount += 1;
      let obj;
      try { obj = JSON.parse(s); } catch (e) { continue; }
      const pg = parseLichessGame(obj, uLower);
      if (pg) games.push(pg);
    }
    if (!games.length) {
      throw new Error(`No standard Rapid, Blitz, or Bullet games found for @${username} on Lichess in that timeframe.`);
    }

    prog(90, `Building stats, openings, rivals, DNA & Ghost Bots for ${games.length.toLocaleString()} games…`);
    await new Promise((r) => setTimeout(r, 20));

    const canonUser = profile.username || username;
    const full = {
      username: canonUser,
      generated_at: new Date().toISOString(),
      platform: "lichess",
      profile: {
        username: canonUser,
        name: (profile.profile && (profile.profile.realName)) || canonUser,
        avatar: "",
        url: profile.url || `${LICHESS}/@/${canonUser}`,
      },
      total_raw_games: rawCount,
      total_standard_3formats: games.length,
      formats: {
        overall: analyzeFormat(games),
        rapid: analyzeFormat(games.filter((g) => g.tc === "rapid")),
        blitz: analyzeFormat(games.filter((g) => g.tc === "blitz")),
        bullet: analyzeFormat(games.filter((g) => g.tc === "bullet")),
      },
    };

    if (profile && profile.perfs) {
      for (const fmt of ["rapid", "blitz", "bullet"]) {
        const perf = profile.perfs[fmt];
        if (perf && typeof perf.rating === "number") {
          full.formats[fmt].current_rating = perf.rating;
        }
      }
    }

    const highlights = buildHighlights(games);
    const activity = buildActivity(games);
    const brilliance = buildBrillianceMates(games);
    const stockfish = emptyStockfish(buildBrowserPuzzles(brilliance));
    const extras = {
      ghosts: buildGhosts(games, canonUser),
      brilliance,
      dna: buildDna(games),
      rivals: buildRivals(games),
      wrapped: buildWrapped(games),
    };

    prog(100, `Loaded ${games.length.toLocaleString()} Lichess games for @${canonUser}!`);
    return {
      username: canonUser,
      isDefault: false,
      platform: "lichess",
      data: { full, stockfish, highlights },
      activity,
      extras,
    };
  }

  window.ChessLiveLoader = { loadUserProfile, loadLichessProfile };
})();
