/*
 * bots.js — "play like my friends" chess bots, built on minichess.js.
 * No ML, no server: a bot = (opening book from a player's real games) +
 * (alpha-beta search with a static eval) + (rating-scaled strength: search
 * depth, blunder rate, move-pick temperature). Higher-rated friends win more.
 *
 * window.ChessBots:
 *   makeBot({name, rating, book})            -> bot object
 *   chooseMove(game, bot)                    -> {from,to,promotion} | null  (game is a MiniChess)
 *   newGame(whiteBot, blackBot, opts?)       -> Match (step()/result)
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
  };
  const mirror = (i) => i ^ 56; // vertical flip for Black

  // Static eval, White-positive centipawns.
  function evalBoard(board) {
    let s = 0;
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      const white = p === p.toUpperCase();
      const t = p.toUpperCase();
      const v = VAL[t] + PST[t][white ? i : mirror(i)];
      s += white ? v : -v;
    }
    return s;
  }

  const nameOf = MiniChess.nameOf;
  const MATE = 100000;

  // Fast legal moves: pseudo-legal filtered by king safety; each keeps its
  // resulting position in .child so search doesn't re-clone. Captures first.
  function genLegal(g) {
    const me = g.turn();
    const ps = g._pseudo(null);
    const out = [];
    for (const m of ps) {
      const c = g.clone(); c._apply(m);
      if (!c.inCheck(me)) { m.child = c; out.push(m); }
    }
    out.sort((a, b) => {
      const av = a.captured ? VAL[a.captured.toUpperCase()] * 10 - VAL[g.board[a.from].toUpperCase()] : 0;
      const bv = b.captured ? VAL[b.captured.toUpperCase()] * 10 - VAL[g.board[b.from].toUpperCase()] : 0;
      return bv - av;
    });
    return out;
  }

  // Legal moves as light {uci,from,to,promotion} (no search children) — for book/blunder picks.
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

  // Quiescence over captures only (cheap: clones only capture moves).
  function quiesce(g, alpha, beta, side, qd) {
    const stand = side * evalBoard(g.board);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (qd <= 0) return alpha;
    const me = g.turn();
    const caps = g._pseudo(null).filter((m) => m.captured);
    caps.sort((a, b) => (VAL[b.captured.toUpperCase()] * 10) - (VAL[a.captured.toUpperCase()] * 10));
    for (const m of caps) {
      const c = g.clone(); c._apply(m);
      if (c.inCheck(me)) continue;
      const score = -quiesce(c, -beta, -alpha, -side, qd - 1);
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(g, depth, alpha, beta, side) {
    if (depth <= 0) return quiesce(g, alpha, beta, side, 2);
    const moves = genLegal(g);
    if (moves.length === 0) return g.inCheck() ? -MATE - depth : 0;
    let best = -Infinity;
    for (const m of moves) {
      const score = -negamax(m.child, depth - 1, -beta, -alpha, -side);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  function scoreRootMoves(g, depth) {
    const side = g.turn() === "w" ? 1 : -1;
    const moves = genLegal(g);
    const scored = [];
    for (const m of moves) {
      const score = -negamax(m.child, depth - 1, -Infinity, Infinity, -side);
      scored.push({ score, from: nameOf(m.from), to: nameOf(m.to), promotion: m.promotion, uci: nameOf(m.from) + nameOf(m.to) + (m.promotion || "") });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored;
  }

  // Rating -> strength knobs (depth capped at 2 for responsive live play).
  function strengthFor(rating) {
    const r = rating || 1200;
    if (r >= 1900) return { depth: 2, blunder: 0.02, temp: 15 };
    if (r >= 1600) return { depth: 2, blunder: 0.05, temp: 35 };
    if (r >= 1350) return { depth: 2, blunder: 0.10, temp: 60 };
    if (r >= 1100) return { depth: 1, blunder: 0.15, temp: 100 };
    return { depth: 1, blunder: 0.22, temp: 150 };
  }

  function makeBot(profile) {
    return {
      name: profile.name || profile.username || "Bot",
      username: profile.username || "",
      rating: profile.rating || 1200,
      book: profile.book || {},        // fenKey -> {uci: weight}
      flag: profile.flag || "",
      params: strengthFor(profile.rating),
      _style: profile.params || null,  // optional override (equal/chaos modes)
    };
  }

  function pickWeighted(obj) {
    const entries = Object.entries(obj);
    let total = 0; for (const [, w] of entries) total += w;
    let r = Math.random() * total;
    for (const [k, w] of entries) { r -= w; if (r <= 0) return k; }
    return entries.length ? entries[0][0] : null;
  }

  // Choose a move for `bot` in position `g` (a MiniChess instance).
  function chooseMove(g, bot) {
    const legal = legalList(g);
    if (!legal.length) return null;
    const P = bot._style || bot.params;

    // 1) Opening book (their real repertoire)
    const bookMoves = bot.book[bookKey(g.fen())];
    if (bookMoves) {
      const uci = pickWeighted(bookMoves);
      const hit = legal.find((m) => m.uci === uci);
      if (hit) return { from: hit.from, to: hit.to, promotion: hit.promotion };
    }

    // 2) Blunder: sometimes just grab a random legal move (weak players hang pieces)
    if (Math.random() < P.blunder) {
      const m = legal[Math.floor(Math.random() * legal.length)];
      return { from: m.from, to: m.to, promotion: m.promotion };
    }

    // 3) Searched choice with softmax temperature over move scores
    const scored = scoreRootMoves(g, P.depth);
    const top = scored[0].score;
    const weights = scored.map((s) => Math.exp((s.score - top) / Math.max(1, P.temp)));
    let total = 0; weights.forEach((w) => (total += w));
    let r = Math.random() * total;
    let chosen = scored[0];
    for (let i = 0; i < scored.length; i++) { r -= weights[i]; if (r <= 0) { chosen = scored[i]; break; } }
    return { from: chosen.from, to: chosen.to, promotion: chosen.promotion };
  }

  // Book key = piece placement + side to move (ignore clocks/ep so books generalise).
  function bookKey(fen) { const p = fen.split(" "); return p[0] + " " + p[1]; }

  // ---- A single bot-vs-bot match ----
  function newGame(whiteBot, blackBot, opts) {
    opts = opts || {};
    const maxPlies = opts.maxPlies || 200;
    const g = new MiniChess();
    const seen = {}; // repetition
    const match = {
      game: g, whiteBot, blackBot,
      moves: [],     // {san, uci, color}
      over: false, result: null, reason: null, ply: 0,
      step() {
        if (this.over) return null;
        const mover = g.turn() === "w" ? whiteBot : blackBot;
        const mv = chooseMove(g, mover);
        if (!mv) { this._finish(g.inCheck() ? (g.turn() === "w" ? "0-1" : "1-0") : "1/2-1/2", g.inCheck() ? "checkmate" : "stalemate"); return null; }
        const applied = g.move(mv);
        const san = applied ? applied.san : (mv.from + mv.to);
        this.moves.push({ san, uci: mv.from + mv.to + (mv.promotion || ""), color: mover === whiteBot ? "w" : "b" });
        this.ply++;
        // termination checks
        if (g.isCheckmate()) this._finish(g.turn() === "w" ? "0-1" : "1-0", "checkmate");
        else if (g.isStalemate()) this._finish("1/2-1/2", "stalemate");
        else if (g.halfmove >= 100) this._finish("1/2-1/2", "50-move rule");
        else if (insufficient(g.board)) this._finish("1/2-1/2", "insufficient material");
        else {
          const k = bookKey(g.fen());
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

  window.ChessBots = { makeBot, chooseMove, newGame, evalBoard, strengthFor, paramsForRating: strengthFor, bookKey, _scoreRootMoves: scoreRootMoves };
})();
