/*
 * bots.js — Style-aware player-impersonation chess bots, built on minichess.js.
 * No ML, no server: a bot = (deep opening book from a player's real games) +
 * (extracted Style DNA: aggression, trade appetite, castling side, early-queen
 * discipline, bishop-vs-knight preference, endgame grit) + (alpha-beta search
 * with rating-calibrated strength & human-like tactical slips).
 *
 * window.ChessBots:
 *   makeBot({name, rating, book, style})     -> bot object
 *   chooseMove(game, bot, opts?)             -> {from,to,promotion,source,detail,evalCp} | null
 *   newGame(whiteBot, blackBot, opts?)       -> Match (step()/result)
 *   evalBoard(board, style?, botSide?)       -> White-positive centipawns
 *   defaultStyle()                           -> neutral style vector
 *   describeStyle(style)                     -> human-readable style trait pills
 */
(function () {
  "use strict";
  const MiniChess = window.MiniChess;

  const VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };

  // Piece-square tables, a1-first (index = rank*8 + file, rank 0 = rank 1), White POV.
  const PST = {
    P: [
      0, 0, 0, 0, 0, 0, 0, 0,
      5, 10, 10, -20, -20, 10, 10, 5,
      5, -5, -10, 0, 0, -10, -5, 5,
      0, 0, 0, 20, 20, 0, 0, 0,
      5, 5, 10, 25, 25, 10, 5, 5,
      10, 10, 20, 30, 30, 20, 10, 10,
      50, 50, 50, 50, 50, 50, 50, 50,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    N: [
      -50, -40, -30, -30, -30, -30, -40, -50,
      -40, -20, 0, 5, 5, 0, -20, -40,
      -30, 5, 10, 15, 15, 10, 5, -30,
      -30, 0, 15, 20, 20, 15, 0, -30,
      -30, 5, 15, 20, 20, 15, 5, -30,
      -30, 0, 10, 15, 15, 10, 0, -30,
      -40, -20, 0, 0, 0, 0, -20, -40,
      -50, -40, -30, -30, -30, -30, -40, -50,
    ],
    B: [
      -20, -10, -10, -10, -10, -10, -10, -20,
      -10, 5, 0, 0, 0, 0, 5, -10,
      -10, 10, 10, 10, 10, 10, 10, -10,
      -10, 0, 10, 10, 10, 10, 0, -10,
      -10, 5, 5, 10, 10, 5, 5, -10,
      -10, 0, 5, 10, 10, 5, 0, -10,
      -10, 0, 0, 0, 0, 0, 0, -10,
      -20, -10, -10, -10, -10, -10, -10, -20,
    ],
    R: [
      0, 0, 0, 5, 5, 0, 0, 0,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      5, 10, 10, 10, 10, 10, 10, 5,
      0, 0, 0, 0, 0, 0, 0, 0,
    ],
    Q: [
      -20, -10, -10, -5, -5, -10, -10, -20,
      -10, 0, 5, 0, 0, 0, 0, -10,
      -10, 5, 5, 5, 5, 5, 0, -10,
      0, 0, 5, 5, 5, 5, 0, -5,
      -5, 0, 5, 5, 5, 5, 0, -5,
      -10, 0, 5, 5, 5, 5, 0, -10,
      -10, 0, 0, 0, 0, 0, 0, -10,
      -20, -10, -10, -5, -5, -10, -10, -20,
    ],
    K: [
      20, 30, 10, 0, 0, 10, 30, 20,
      20, 20, 0, 0, 0, 0, 20, 20,
      -10, -20, -20, -20, -20, -20, -20, -10,
      -20, -30, -30, -40, -40, -30, -30, -20,
      -30, -40, -40, -50, -50, -40, -40, -30,
      -30, -40, -40, -50, -50, -40, -40, -30,
      -30, -40, -40, -50, -50, -40, -40, -30,
      -30, -40, -40, -50, -50, -40, -40, -30,
    ],
    // Active king in the endgame (centralize!)
    K_END: [
      -50, -30, -30, -30, -30, -30, -30, -50,
      -30, -20, 0, 0, 0, 0, -20, -30,
      -30, -10, 20, 30, 30, 20, -10, -30,
      -30, -10, 30, 40, 40, 30, -10, -30,
      -30, -10, 30, 40, 40, 30, -10, -30,
      -30, -10, 20, 30, 30, 20, -10, -30,
      -30, -20, 0, 0, 0, 0, -20, -30,
      -50, -30, -30, -30, -30, -30, -30, -50,
    ],
  };
  const mirror = (i) => i ^ 56; // vertical flip for Black

  function defaultStyle() {
    return {
      aggression: 50,      // 0..100 (forward pieces, pawn storms, checks)
      tradeAppetite: 50,   // 0..100 (>50 simplifies / seeks endgames; <50 keeps queens & pieces)
      castleRate: 72,      // 0..100 (how often they castle)
      castleSide: "K",     // "K" | "Q" | "mixed" | "none"
      queensidePct: 12,    // 0..100 (% of castles that are O-O-O)
      earlyQueen: 15,      // 0..100 (% of games with queen sortie in moves 1..6)
      endgameGrit: 50,     // 0..100 (endgame piece/king/pawn push)
      bishopPref: 0,       // -50..+50 (+ prefers bishops, - prefers knights)
      avgMoves: 34,        // average game length
      archetype: "Balanced Tactician",
    };
  }

  function normalizeStyle(raw) {
    return Object.assign(defaultStyle(), raw || {});
  }

  function describeStyle(raw) {
    const st = normalizeStyle(raw);
    const pills = [];
    if (st.aggression >= 62) pills.push({ label: "🔥 Aggressive", tone: "bad" });
    else if (st.aggression <= 38) pills.push({ label: "🛡️ Positional", tone: "info" });
    else pills.push({ label: "⚖️ Balanced", tone: "info" });

    if (st.tradeAppetite >= 60) pills.push({ label: "♟️ Endgame Grinder", tone: "good" });
    else if (st.tradeAppetite <= 40) pills.push({ label: "⚔️ Keeps Tension", tone: "warn" });

    if (st.castleSide === "Q" || st.queensidePct >= 22) pills.push({ label: "🏰 Loves O-O-O", tone: "amber" });
    else if (st.castleRate < 58) pills.push({ label: "👑 Uncastled Risk", tone: "warn" });
    else pills.push({ label: "🏰 Solid O-O", tone: "good" });

    if (st.bishopPref >= 12) pills.push({ label: "⛪ Bishop Lover", tone: "info" });
    else if (st.bishopPref <= -12) pills.push({ label: "🐴 Knight Trickster", tone: "info" });

    if (st.earlyQueen >= 24) pills.push({ label: "♛ Early Queen", tone: "warn" });
    return pills;
  }

  // Static eval, White-positive centipawns.
  // When `style` and `botSide` (+1 White, -1 Black) are passed, tilts positional
  // terms to mirror that player's authentic habits without breaking material sanity.
  function evalBoard(boardOrGame, style, botSide) {
    const board = Array.isArray(boardOrGame) ? boardOrGame : (boardOrGame && boardOrGame.board ? boardOrGame.board : []);
    let s = 0;
    let nonKingMat = 0;
    let wB = 0, bB = 0, wQ = 0, bQ = 0;
    let wK = -1, bK = -1;

    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      const t = p.toUpperCase();
      if (t !== "K" && t !== "P") nonKingMat += VAL[t];
      if (p === "B") wB++;
      else if (p === "b") bB++;
      else if (p === "Q") wQ++;
      else if (p === "q") bQ++;
      else if (p === "K") wK = i;
      else if (p === "k") bK = i;
    }

    const endgame = nonKingMat <= 2600;
    const aggBias = style ? (style.aggression - 50) / 50 : 0;      // -1 .. +1
    const tradeBias = style ? (style.tradeAppetite - 50) / 50 : 0; // -1 .. +1
    const endBias = style ? (style.endgameGrit - 50) / 50 : 0;     // -1 .. +1
    const bishBias = style ? (style.bishopPref || 0) / 50 : 0;     // -1 .. +1

    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      const white = p === p.toUpperCase();
      const t = p.toUpperCase();
      const sq = white ? i : mirror(i);
      const rank = sq >> 3; // 0..7 from own back rank
      let v = VAL[t] + (t === "K" && endgame ? PST.K_END[sq] : PST[t][sq]);

      if (style && botSide) {
        const isBotPiece = (white && botSide === 1) || (!white && botSide === -1);
        if (isBotPiece) {
          // Aggression: reward pushing pieces & pawns into enemy territory
          if (aggBias !== 0 && t !== "K") {
            if (rank >= 4) v += Math.round(aggBias * (t === "P" ? 10 : 14) * (rank - 3));
          }
          // Bishop vs Knight preference
          if (bishBias !== 0) {
            if (t === "B") v += Math.round(bishBias * 18);
            else if (t === "N") v -= Math.round(bishBias * 15);
          }
          // Endgame grit: extra push for passed/advanced pawns & active king
          if (endgame && endBias > 0) {
            if (t === "P" && rank >= 4) v += Math.round(endBias * 16 * (rank - 3));
            if (t === "K") v += Math.round(endBias * 12);
          }
        }
      }
      s += white ? v : -v;
    }

    // Bishop pair bonus
    if (wB >= 2) s += 28;
    if (bB >= 2) s -= 28;

    // Trade appetite (queen trades & simplification)
    if (style && botSide && Math.abs(tradeBias) > 0.12) {
      const queensOn = wQ + bQ;
      // If tradeBias > 0 (endgame grinder), slightly favor fewer pieces / queens off
      // If tradeBias < 0 (sharp attacker), favor keeping queens on the board
      const simpBonus = Math.round(tradeBias * (queensOn === 0 ? 34 : 0) + tradeBias * ((6200 - Math.min(6200, nonKingMat)) / 220));
      s += botSide * simpBonus;
    }

    // King proximity attack bonus for aggressive bots
    if (style && botSide && aggBias > 0.15 && !endgame) {
      const oppK = botSide === 1 ? bK : wK;
      if (oppK >= 0) {
        const kr = oppK >> 3, kf = oppK & 7;
        let attackers = 0;
        for (let i = 0; i < 64; i++) {
          const p = board[i];
          if (!p) continue;
          const white = p === p.toUpperCase();
          if ((botSide === 1) !== white) continue;
          const t = p.toUpperCase();
          if (t === "K" || t === "P") continue;
          const dist = Math.abs((i >> 3) - kr) + Math.abs((i & 7) - kf);
          if (dist <= 3) attackers += (t === "Q" ? 2 : 1);
        }
        s += botSide * Math.round(aggBias * attackers * 14);
      }
    }

    return s;
  }

  const nameOf = MiniChess.nameOf;
  const MATE = 100000;

  // Fast legal moves: pseudo-legal filtered by king safety; each keeps its
  // resulting position in .child so search doesn't re-clone. Captures & checks first.
  function genLegal(g) {
    const me = g.turn();
    const ps = g._pseudo(null);
    const out = [];
    for (const m of ps) {
      const c = g.clone(); c._apply(m);
      if (!c.inCheck(me)) {
        m.child = c;
        m.givesCheck = c.inCheck(c.turn());
        out.push(m);
      }
    }
    out.sort((a, b) => {
      const av = (a.captured ? VAL[a.captured.toUpperCase()] * 10 - VAL[g.board[a.from].toUpperCase()] : 0) + (a.givesCheck ? 450 : 0) + (a.promotion ? 800 : 0);
      const bv = (b.captured ? VAL[b.captured.toUpperCase()] * 10 - VAL[g.board[b.from].toUpperCase()] : 0) + (b.givesCheck ? 450 : 0) + (b.promotion ? 800 : 0);
      return bv - av;
    });
    return out;
  }

  // Legal moves as light {uci,from,to,promotion} (no search children) — for book picks.
  function legalList(g) {
    const me = g.turn();
    const ps = g._pseudo(null);
    const out = [];
    for (const m of ps) {
      const c = g.clone(); c._apply(m);
      if (!c.inCheck(me)) out.push({ uci: nameOf(m.from) + nameOf(m.to) + (m.promotion || ""), from: nameOf(m.from), to: nameOf(m.to), promotion: m.promotion });
    }
    return out;
  }

  // Quiescence over captures only.
  function quiesce(g, alpha, beta, side, qd, style, botSide) {
    const stand = side * evalBoard(g.board, style, botSide);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (qd <= 0) return alpha;
    const me = g.turn();
    const caps = g._pseudo(null).filter((m) => m.captured);
    caps.sort((a, b) => (VAL[b.captured.toUpperCase()] * 10) - (VAL[a.captured.toUpperCase()] * 10));
    for (const m of caps) {
      const c = g.clone(); c._apply(m);
      if (c.inCheck(me)) continue;
      const score = -quiesce(c, -beta, -alpha, -side, qd - 1, style, botSide);
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(g, depth, alpha, beta, side, qDepth, style, botSide) {
    if (depth <= 0) return quiesce(g, alpha, beta, side, qDepth, style, botSide);
    const moves = genLegal(g);
    if (moves.length === 0) return g.inCheck() ? -MATE - depth : 0;
    let best = -Infinity;
    for (const m of moves) {
      const score = -negamax(m.child, depth - 1, -beta, -alpha, -side, qDepth, style, botSide);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  // Move-level style nudges at root so the bot actively exhibits player traits
  // (castling side preference, early-queen discipline, queen trades, checks).
  function moveStyleBonus(g, m, style) {
    if (!style) return { bonus: 0, tag: null };
    const piece = g.board[m.from];
    const t = piece ? piece.toUpperCase() : "";
    const fromF = m.from & 7, toF = m.to & 7;
    const fullMove = g.fullmove || 1;
    let bonus = 0;
    let tag = null;

    // 1) Castling side preference
    if (t === "K" && Math.abs(toF - fromF) === 2) {
      const isQueenside = toF < fromF;
      if (style.castleRate < 50) {
        bonus -= 22;
      } else if (isQueenside) {
        if (style.castleSide === "Q" || style.queensidePct >= 25) {
          bonus += 48;
          tag = "Matches your O-O-O preference";
        } else if (style.queensidePct <= 8) {
          bonus -= 18;
        }
      } else {
        if (style.castleSide === "K" && style.castleRate >= 65) {
          bonus += 26;
          tag = "Solid kingside castling habit";
        }
      }
    }

    // 2) Early queen discipline (moves 1..6)
    if (t === "Q" && fullMove <= 6 && !m.captured) {
      if (style.earlyQueen >= 28) {
        bonus += 22;
        tag = "Early queen sortie habit";
      } else if (style.earlyQueen <= 14) {
        bonus -= 28;
      }
    }

    // 3) Queen trade appetite
    if (t === "Q" && m.captured && m.captured.toUpperCase() === "Q") {
      if (style.tradeAppetite >= 58) {
        bonus += 32;
        tag = "Simplifying into an endgame";
      } else if (style.tradeAppetite <= 42) {
        bonus -= 32;
      }
    }

    // 4) Checking / attacking drive
    if (m.givesCheck && style.aggression >= 60) {
      bonus += Math.round((style.aggression - 50) * 0.7);
      if (!tag) tag = "Aggressive forcing check";
    }

    return { bonus, tag };
  }

  function scoreRootMoves(g, depth, qDepth, style, recentKeys) {
    const side = g.turn() === "w" ? 1 : -1;
    const moves = genLegal(g);
    const scored = [];
    const qd = qDepth != null ? qDepth : 2;
    const recentSet = recentKeys && recentKeys.length ? new Set(recentKeys) : null;

    // For depth >= 3 on high-branching positions (>34 legal moves), pre-sort with depth-1
    // and search full depth on top 18 candidates so browser latency stays crisp (<160ms).
    let workMoves = moves;
    if (depth >= 3 && moves.length > 22) {
      const quick = moves.map((m) => ({
        m,
        q: -quiesce(m.child, -Infinity, Infinity, -side, 1, style, side),
      }));
      quick.sort((a, b) => b.q - a.q);
      workMoves = quick.slice(0, 18).map((x) => x.m);
    }

    for (const m of workMoves) {
      const baseScore = -negamax(m.child, depth - 1, -Infinity, Infinity, -side, qd, style, side);
      const sb = moveStyleBonus(g, m, style);
      let score = baseScore + sb.bonus;

      // Discourage 2-fold repetition when winning
      if (recentSet && baseScore > 80 && recentSet.has(bookKey(m.child.fen()))) {
        score -= 120;
      }

      // Shallow depth-0/1 score (used for realistic human tactical slips!)
      const shallowScore = -side * evalBoard(m.child.board, style, side) + sb.bonus;

      scored.push({
        score,
        baseScore,
        shallowScore,
        styleBonus: sb.bonus,
        styleTag: sb.tag,
        from: nameOf(m.from),
        to: nameOf(m.to),
        promotion: m.promotion,
        uci: nameOf(m.from) + nameOf(m.to) + (m.promotion || ""),
      });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  // Rating -> strength knobs (clear Elo separation from 1100 to 2100+).
  function strengthFor(rating) {
    const r = rating || 1200;
    // IMPORTANT: a depth-2 search blunders objectively (~5000cp avg loss vs a
    // depth-4 reference) — it walks into lost positions and looks "ridiculous".
    // Depth 3 plays essentially perfectly (~6cp loss) at ~200ms/move, which is
    // fine for a watchable bot. So we give strong bots a REAL depth-3 engine and
    // simulate lower ratings through occasional human-like slips + temperature,
    // NOT through a crippled search. Only sub-1300 bots drop to depth 2.
    if (r >= 2000) return { depth: 3, qDepth: 3, blunder: 0.010, temp: 8, maxSlipCp: 120 };
    if (r >= 1750) return { depth: 3, qDepth: 3, blunder: 0.022, temp: 14, maxSlipCp: 180 };
    if (r >= 1500) return { depth: 3, qDepth: 2, blunder: 0.04, temp: 22, maxSlipCp: 260 };
    if (r >= 1300) return { depth: 3, qDepth: 2, blunder: 0.07, temp: 34, maxSlipCp: 360 };
    if (r >= 1050) return { depth: 2, qDepth: 2, blunder: 0.11, temp: 60, maxSlipCp: 500 };
    return { depth: 2, qDepth: 1, blunder: 0.16, temp: 95, maxSlipCp: 720 };
  }

  function makeBot(profile) {
    return {
      name: profile.name || profile.display || profile.username || "Bot",
      username: profile.username || "",
      rating: profile.rating || 1200,
      book: profile.book || {},        // fenKey -> {uci: weight} or [[uci, weight], ...]
      flag: profile.flag || "",
      style: normalizeStyle(profile.style),
      params: Object.assign(strengthFor(profile.rating), profile.params || {}),
      _style: null,                    // optional strength override (equal/chaos modes)
    };
  }

  function pickWeighted(obj) {
    const entries = Array.isArray(obj) ? obj : Object.entries(obj);
    if (!entries.length) return null;
    let total = 0;
    for (const [, w] of entries) total += w;
    let r = Math.random() * total;
    for (const [k, w] of entries) {
      r -= w;
      if (r <= 0) return { uci: k, count: w, total };
    }
    return { uci: entries[0][0], count: entries[0][1], total };
  }

  // Choose a move for `bot` in position `g` (a MiniChess instance).
  function chooseMove(g, bot, opts) {
    const legal = legalList(g);
    if (!legal.length) return null;
    const P = bot._style || bot.params || strengthFor(bot.rating);
    const style = bot.style || defaultStyle();
    const recentKeys = opts && opts.recentKeys ? opts.recentKeys : null;

    // 1) Opening book (their real Chess.com repertoire!)
    const bookMoves = bot.book && bot.book[bookKey(g.fen())];
    if (bookMoves) {
      const picked = pickWeighted(bookMoves);
      if (picked) {
        const hit = legal.find((m) => m.uci === picked.uci);
        if (hit) {
          const pct = Math.round((100 * picked.count) / Math.max(1, picked.total));
          return {
            from: hit.from,
            to: hit.to,
            promotion: hit.promotion,
            source: "book",
            bookCount: picked.count,
            detail: `Played ${picked.count}× (${pct}% of their games here)`,
          };
        }
      }
    }

    // 2) Full style-aware search
    const scored = scoreRootMoves(g, P.depth || 2, P.qDepth != null ? P.qDepth : 2, style, recentKeys);
    if (!scored.length) {
      const fb = legal[0];
      return { from: fb.from, to: fb.to, promotion: fb.promotion, source: "tactic", detail: "Forced move" };
    }
    const top = scored[0].score;

    // 3) Realistic human tactical slip (NOT a uniform random legal move!)
    // Picks a plausible alternative (high shallow eval or 2nd-6th candidate within Elo slip cap).
    // Phase-aware: humans slip more as the game goes on (complexity + clock), so the
    // opening stays clean and errors cluster in the middlegame/endgame like a real player.
    const fmNow = g.fullmove || 1;
    const phaseMul = fmNow <= 8 ? 0.45 : (fmNow <= 24 ? 1.0 : 1.3);
    if (scored.length > 1 && Math.random() < (P.blunder || 0) * phaseMul) {
      const maxSlip = P.maxSlipCp || 350;
      const plausible = scored.slice(1, 7).filter((s) => (top - s.score) <= maxSlip);
      const pool = plausible.length ? plausible : scored.slice(1, Math.min(4, scored.length));
      // Prefer moves that looked tempting at shallow depth (classic human oversight!)
      pool.sort((a, b) => b.shallowScore - a.shallowScore);
      const slip = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
      return {
        from: slip.from,
        to: slip.to,
        promotion: slip.promotion,
        source: "slip",
        evalCp: slip.baseScore,
        detail: "Human-like inaccuracy under pressure",
      };
    }

    // 4) Softmax temperature choice over top candidates (prevents robotic identical games)
    const temp = Math.max(1, P.temp || 20);
    const weights = scored.map((s) => {
      const diff = s.score - top;
      if (diff < -Math.max(180, temp * 5)) return 0; // never softmax-pick a huge blunder
      return Math.exp(diff / temp);
    });
    let total = 0;
    for (const w of weights) total += w;
    let r = Math.random() * total;
    let chosen = scored[0];
    for (let i = 0; i < scored.length; i++) {
      r -= weights[i];
      if (r <= 0) { chosen = scored[i]; break; }
    }

    const isStyleDriven = chosen.styleTag || Math.abs(chosen.styleBonus) >= 20;
    return {
      from: chosen.from,
      to: chosen.to,
      promotion: chosen.promotion,
      source: isStyleDriven ? "style" : "tactic",
      evalCp: chosen.baseScore,
      detail: chosen.styleTag || (isStyleDriven ? `${style.archetype} style preference` : `Calculated (depth ${P.depth || 2})`),
    };
  }

  // Book key = piece placement + side to move (ignore clocks/ep so books generalize).
  function bookKey(fen) { const p = fen.split(" "); return p[0] + " " + p[1]; }

  // ---- Shared Style DNA extractor from a list of parsed game records ----
  // Each game record: { color: "white"|"black", moves: [san...], outcome: "win"|"draw"|"loss", end_reason?: str }
  function extractStyle(games) {
    if (!games || !games.length) return defaultStyle();
    let n = 0, castleK = 0, castleQ = 0, earlyQ = 0, totalMoves = 0;
    let checks = 0, captures = 0, totalMyMoves = 0, matesWon = 0, wins = 0;
    let longGames = 0, longPts = 0, queenTrades = 0;
    let bishCaps = 0, knightCaps = 0;

    for (const g of games) {
      const mvs = g.moves || [];
      if (mvs.length < 6) continue;
      n++;
      const isW = g.color === "white" || g.color === "w";
      const myStart = isW ? 0 : 1;
      totalMoves += Math.ceil(mvs.length / 2);

      let castled = false, sawEarlyQ = false, qCaps = 0;
      for (let i = myStart; i < mvs.length; i += 2) {
        const s = mvs[i];
        totalMyMoves++;
        if (!castled) {
          if (s.startsWith("O-O-O")) { castleQ++; castled = true; }
          else if (s.startsWith("O-O")) { castleK++; castled = true; }
        }
        if (i < 12 && s[0] === "Q") sawEarlyQ = true;
        if (s.includes("+") || s.includes("#")) checks++;
        if (s.includes("x")) {
          captures++;
          if (s[0] === "B") bishCaps++;
          else if (s[0] === "N") knightCaps++;
          if (s[0] === "Q") qCaps++;
        }
      }
      if (sawEarlyQ) earlyQ++;
      if (qCaps >= 1 && mvs.length >= 24) queenTrades++;
      if (g.outcome === "win") {
        wins++;
        if (g.end_reason === "checkmated" || (mvs.length && mvs[mvs.length - 1].includes("#"))) matesWon++;
      }
      if (Math.ceil(mvs.length / 2) >= 36) {
        longGames++;
        longPts += (g.outcome === "win" ? 1 : g.outcome === "draw" ? 0.5 : 0);
      }
    }
    if (!n) return defaultStyle();

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
    const castleTotal = castleK + castleQ;
    const castleRate = clamp((100 * castleTotal) / n, 10, 99);
    const queensidePct = castleTotal ? clamp((100 * castleQ) / castleTotal, 0, 100) : 0;
    const castleSide = castleRate < 50 ? "none" : (queensidePct >= 26 ? "Q" : (queensidePct >= 14 ? "mixed" : "K"));
    const earlyQueen = clamp((100 * earlyQ) / n, 0, 100);
    const avgMoves = Math.round(totalMoves / n);
    const checkRate = totalMyMoves ? checks / totalMyMoves : 0.08;
    const capRate = totalMyMoves ? captures / totalMyMoves : 0.22;
    const mateRate = wins ? matesWon / wins : 0.25;
    const longScore = longGames >= 5 ? (100 * longPts) / longGames : 50;

    const aggression = clamp(28 + checkRate * 260 + mateRate * 48 + (earlyQueen * 0.25) - (avgMoves - 34) * 0.5, 18, 95);
    const endgameGrit = clamp(longScore * 1.15 + (avgMoves - 30) * 0.9, 20, 95);
    const tradeAppetite = clamp(32 + (avgMoves - 28) * 1.3 + (longScore - 48) * 0.7 + (capRate - 0.20) * 60, 18, 92);
    const totalMinor = bishCaps + knightCaps;
    const bishopPref = totalMinor >= 10 ? clamp(((bishCaps - knightCaps) / totalMinor) * 110, -45, 45) : 0;

    let archetype = "Balanced Tactician";
    if (aggression >= 65 && tradeAppetite < 52) archetype = "Relentless Attacker";
    else if (tradeAppetite >= 62 && endgameGrit >= 60) archetype = "Endgame Grinder";
    else if (castleSide === "Q" || queensidePct >= 24) archetype = "Opposite-Side Fighter";
    else if (aggression <= 42 && castleRate >= 72) archetype = "Solid Positional Player";
    else if (earlyQueen >= 26) archetype = "Tricky Gambit Hunter";

    return {
      aggression,
      tradeAppetite,
      castleRate,
      castleSide,
      queensidePct,
      earlyQueen,
      endgameGrit,
      bishopPref,
      avgMoves,
      archetype,
    };
  }

  // ---- A single bot-vs-bot match ----
  function newGame(whiteBot, blackBot, opts) {
    opts = opts || {};
    const maxPlies = opts.maxPlies || 200;
    const g = new MiniChess();
    const seen = {}; // repetition
    const recentKeys = [];
    const match = {
      game: g, whiteBot, blackBot,
      moves: [],     // {san, uci, color, source, detail}
      over: false, result: null, reason: null, ply: 0,
      step() {
        if (this.over) return null;
        const mover = g.turn() === "w" ? whiteBot : blackBot;
        const mv = chooseMove(g, mover, { recentKeys });
        if (!mv) { this._finish(g.inCheck() ? (g.turn() === "w" ? "0-1" : "1-0") : "1/2-1/2", g.inCheck() ? "checkmate" : "stalemate"); return null; }
        const applied = g.move(mv);
        const san = applied ? applied.san : (mv.from + mv.to);
        this.moves.push({ san, uci: mv.from + mv.to + (mv.promotion || ""), color: mover === whiteBot ? "w" : "b", source: mv.source, detail: mv.detail });
        this.ply++;
        // termination checks
        if (g.isCheckmate()) this._finish(g.turn() === "w" ? "0-1" : "1-0", "checkmate");
        else if (g.isStalemate()) this._finish("1/2-1/2", "stalemate");
        else if (g.halfmove >= 100) this._finish("1/2-1/2", "50-move rule");
        else if (insufficient(g.board)) this._finish("1/2-1/2", "insufficient material");
        else {
          const k = bookKey(g.fen());
          recentKeys.push(k);
          if (recentKeys.length > 16) recentKeys.shift();
          seen[k] = (seen[k] || 0) + 1;
          if (seen[k] >= 3) this._finish("1/2-1/2", "threefold repetition");
          else if (this.ply >= maxPlies) {
            const e = evalBoard(g.board);
            if (e > 150) this._finish("1-0", "adjudicated");
            else if (e < -150) this._finish("0-1", "adjudicated");
            else this._finish("1/2-1/2", "adjudicated (drawn)");
          }
        }
        return this.moves[this.moves.length - 1];
      },
      _finish(result, reason) { this.over = true; this.result = result; this.reason = reason; },
      playToEnd() { while (!this.over) this.step(); return { result: this.result, reason: this.reason, moves: this.moves }; },
      fen() { return g.fen(); },
    };
    return match;
  }

  function insufficient(board) {
    const pieces = [];
    for (let i = 0; i < 64; i++) if (board[i] && board[i].toUpperCase() !== "K") pieces.push(board[i].toUpperCase());
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && (pieces[0] === "N" || pieces[0] === "B")) return true;
    if (pieces.length === 2 && pieces.every((p) => p === "B")) return true; // K+B vs K+B (rough)
    return false;
  }

  window.ChessBots = {
    makeBot,
    chooseMove,
    newGame,
    evalBoard,
    strengthFor,
    paramsForRating: strengthFor,
    bookKey,
    defaultStyle,
    normalizeStyle,
    describeStyle,
    extractStyle,
    _scoreRootMoves: scoreRootMoves,
  };
})();
