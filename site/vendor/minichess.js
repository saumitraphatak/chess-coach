/*
 * minichess.js — a tiny, dependency-free, offline chess move engine.
 * Written for the Chess Coach app so puzzles can use real, legal moves
 * (castling, en passant, promotion, check/checkmate, SAN) with no CDN.
 *
 * Board index: 0..63, idx = rank*8 + file, file a=0..h=7, rank 1=0..8=7.
 * Pieces: 'P N B R Q K' = white, lowercase = black, null = empty.
 *
 * API (window.MiniChess):
 *   const g = new MiniChess(fen);
 *   g.turn()                         -> 'w' | 'b'
 *   g.get('e4')                      -> 'P' | 'p' | ... | null
 *   g.fen()                          -> FEN string
 *   g.moves()                        -> [{from,to,promotion,san,flags,captured,piece}]
 *   g.moves({square:'e2'})           -> legal moves from a square
 *   g.legalDestinations('e2')        -> [{to,promotion}]
 *   g.isLegal('e2','e4')             -> bool
 *   g.move('e7e8q' | {from,to,promotion}) -> move object or null (applies it)
 *   g.moveSan('Nf3')                 -> move object or null (applies it)
 *   g.inCheck()                      -> bool (side to move)
 *   g.isCheckmate() / g.isStalemate() / g.isGameOver()
 *   g.clone()                        -> independent copy
 */
(function () {
  "use strict";

  const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const WHITE = "w", BLACK = "b";

  const KNIGHT_D = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
  const KING_D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const BISHOP_D = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  const ROOK_D = [[1, 0], [0, 1], [-1, 0], [0, -1]];

  function fileOf(i) { return i & 7; }
  function rankOf(i) { return i >> 3; }
  function idx(f, r) { return r * 8 + f; }
  function onBoard(f, r) { return f >= 0 && f < 8 && r >= 0 && r < 8; }
  function nameOf(i) { return FILES[fileOf(i)] + (rankOf(i) + 1); }
  function idxOf(name) { return idx(name.charCodeAt(0) - 97, parseInt(name[1], 10) - 1); }
  function isWhitePiece(p) { return p && p === p.toUpperCase(); }
  function colorOf(p) { return p ? (p === p.toUpperCase() ? WHITE : BLACK) : null; }

  function MiniChess(fen) {
    this.board = new Array(64).fill(null);
    this.turnColor = WHITE;
    this.castling = "";
    this.ep = -1;            // en-passant target square index, or -1
    this.halfmove = 0;
    this.fullmove = 1;
    this.load(fen || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  }

  MiniChess.prototype.load = function (fen) {
    const parts = fen.trim().split(/\s+/);
    const rows = parts[0].split("/");
    this.board.fill(null);
    for (let r = 0; r < 8; r++) {
      const row = rows[7 - r]; // FEN lists rank 8 first
      let f = 0;
      for (const ch of row) {
        if (ch >= "1" && ch <= "8") { f += parseInt(ch, 10); }
        else { this.board[idx(f, r)] = ch; f++; }
      }
    }
    this.turnColor = (parts[1] === "b") ? BLACK : WHITE;
    this.castling = (parts[2] && parts[2] !== "-") ? parts[2] : "";
    this.ep = (parts[3] && parts[3] !== "-") ? idxOf(parts[3]) : -1;
    this.halfmove = parts[4] ? parseInt(parts[4], 10) : 0;
    this.fullmove = parts[5] ? parseInt(parts[5], 10) : 1;
    return this;
  };

  MiniChess.prototype.fen = function () {
    let rows = [];
    for (let r = 7; r >= 0; r--) {
      let row = "", empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[idx(f, r)];
        if (!p) { empty++; }
        else { if (empty) { row += empty; empty = 0; } row += p; }
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join("/") + " " + this.turnColor + " " +
      (this.castling || "-") + " " + (this.ep >= 0 ? nameOf(this.ep) : "-") +
      " " + this.halfmove + " " + this.fullmove;
  };

  MiniChess.prototype.turn = function () { return this.turnColor; };
  MiniChess.prototype.get = function (sq) { return this.board[idxOf(sq)] || null; };
  MiniChess.prototype.clone = function () {
    const c = new MiniChess();
    c.board = this.board.slice();
    c.turnColor = this.turnColor;
    c.castling = this.castling;
    c.ep = this.ep;
    c.halfmove = this.halfmove;
    c.fullmove = this.fullmove;
    return c;
  };

  // Is square (index i) attacked by `color`?
  MiniChess.prototype.attacked = function (i, color) {
    const f0 = fileOf(i), r0 = rankOf(i);
    const b = this.board;

    // Pawns
    if (color === WHITE) {
      // white pawn attacks upward; it would sit one rank below the target
      for (const df of [-1, 1]) {
        const f = f0 + df, r = r0 - 1;
        if (onBoard(f, r) && b[idx(f, r)] === "P") return true;
      }
    } else {
      for (const df of [-1, 1]) {
        const f = f0 + df, r = r0 + 1;
        if (onBoard(f, r) && b[idx(f, r)] === "p") return true;
      }
    }
    // Knights
    const N = color === WHITE ? "N" : "n";
    for (const [df, dr] of KNIGHT_D) {
      const f = f0 + df, r = r0 + dr;
      if (onBoard(f, r) && b[idx(f, r)] === N) return true;
    }
    // King
    const K = color === WHITE ? "K" : "k";
    for (const [df, dr] of KING_D) {
      const f = f0 + df, r = r0 + dr;
      if (onBoard(f, r) && b[idx(f, r)] === K) return true;
    }
    // Sliding: bishop/queen on diagonals
    const B = color === WHITE ? "B" : "b";
    const Q = color === WHITE ? "Q" : "q";
    const R = color === WHITE ? "R" : "r";
    for (const [df, dr] of BISHOP_D) {
      let f = f0 + df, r = r0 + dr;
      while (onBoard(f, r)) {
        const p = b[idx(f, r)];
        if (p) { if (p === B || p === Q) return true; break; }
        f += df; r += dr;
      }
    }
    for (const [df, dr] of ROOK_D) {
      let f = f0 + df, r = r0 + dr;
      while (onBoard(f, r)) {
        const p = b[idx(f, r)];
        if (p) { if (p === R || p === Q) return true; break; }
        f += df; r += dr;
      }
    }
    return false;
  };

  MiniChess.prototype.kingIndex = function (color) {
    const K = color === WHITE ? "K" : "k";
    for (let i = 0; i < 64; i++) if (this.board[i] === K) return i;
    return -1;
  };

  MiniChess.prototype.inCheck = function (color) {
    color = color || this.turnColor;
    const ki = this.kingIndex(color);
    if (ki < 0) return false;
    return this.attacked(ki, color === WHITE ? BLACK : WHITE);
  };

  // Generate pseudo-legal moves (before self-check filtering).
  MiniChess.prototype._pseudo = function (onlyFrom) {
    const me = this.turnColor, them = me === WHITE ? BLACK : WHITE;
    const b = this.board;
    const out = [];
    const start = onlyFrom != null ? onlyFrom : 0;
    const end = onlyFrom != null ? onlyFrom : 63;

    const push = (from, to, extra) => {
      out.push(Object.assign({ from, to, promotion: null, captured: b[to] || null, piece: b[from] }, extra || {}));
    };

    for (let i = start; i <= end; i++) {
      const p = b[i];
      if (!p || colorOf(p) !== me) continue;
      const type = p.toUpperCase();
      const f0 = fileOf(i), r0 = rankOf(i);

      if (type === "P") {
        const dir = me === WHITE ? 1 : -1;
        const startRank = me === WHITE ? 1 : 6;
        const promoRank = me === WHITE ? 7 : 0;
        // forward one
        const r1 = r0 + dir;
        if (onBoard(f0, r1) && !b[idx(f0, r1)]) {
          if (r1 === promoRank) for (const pr of ["q", "r", "b", "n"]) push(i, idx(f0, r1), { promotion: pr });
          else push(i, idx(f0, r1));
          // forward two
          if (r0 === startRank && !b[idx(f0, r0 + 2 * dir)]) push(i, idx(f0, r0 + 2 * dir), { double: true });
        }
        // captures
        for (const df of [-1, 1]) {
          const f = f0 + df, r = r0 + dir;
          if (!onBoard(f, r)) continue;
          const t = idx(f, r);
          if (b[t] && colorOf(b[t]) === them) {
            if (r === promoRank) for (const pr of ["q", "r", "b", "n"]) push(i, t, { promotion: pr });
            else push(i, t);
          } else if (t === this.ep) {
            push(i, t, { ep: true, captured: me === WHITE ? "p" : "P" });
          }
        }
      } else if (type === "N") {
        for (const [df, dr] of KNIGHT_D) {
          const f = f0 + df, r = r0 + dr;
          if (!onBoard(f, r)) continue;
          const t = idx(f, r);
          if (!b[t] || colorOf(b[t]) === them) push(i, t);
        }
      } else if (type === "K") {
        for (const [df, dr] of KING_D) {
          const f = f0 + df, r = r0 + dr;
          if (!onBoard(f, r)) continue;
          const t = idx(f, r);
          if (!b[t] || colorOf(b[t]) === them) push(i, t);
        }
        // castling
        const rights = this.castling;
        const kSide = me === WHITE ? "K" : "k";
        const qSide = me === WHITE ? "Q" : "q";
        const rank = me === WHITE ? 0 : 7;
        if (i === idx(4, rank) && !this.attacked(i, them)) {
          if (rights.includes(kSide) && !b[idx(5, rank)] && !b[idx(6, rank)] &&
            b[idx(7, rank)] === (me === WHITE ? "R" : "r") &&
            !this.attacked(idx(5, rank), them) && !this.attacked(idx(6, rank), them)) {
            push(i, idx(6, rank), { castle: "k" });
          }
          if (rights.includes(qSide) && !b[idx(3, rank)] && !b[idx(2, rank)] && !b[idx(1, rank)] &&
            b[idx(0, rank)] === (me === WHITE ? "R" : "r") &&
            !this.attacked(idx(3, rank), them) && !this.attacked(idx(2, rank), them)) {
            push(i, idx(2, rank), { castle: "q" });
          }
        }
      } else {
        const dirs = type === "B" ? BISHOP_D : type === "R" ? ROOK_D : BISHOP_D.concat(ROOK_D);
        for (const [df, dr] of dirs) {
          let f = f0 + df, r = r0 + dr;
          while (onBoard(f, r)) {
            const t = idx(f, r);
            if (!b[t]) { push(i, t); }
            else { if (colorOf(b[t]) === them) push(i, t); break; }
            f += df; r += dr;
          }
        }
      }
    }
    return out;
  };

  // Apply a pseudo-move object to a (cloned) board without legality checks.
  MiniChess.prototype._apply = function (m) {
    const b = this.board;
    const me = this.turnColor;
    const piece = b[m.from];
    b[m.to] = m.promotion ? (me === WHITE ? m.promotion.toUpperCase() : m.promotion.toLowerCase()) : piece;
    b[m.from] = null;
    if (m.ep) { // remove captured pawn behind target
      const capSq = idx(fileOf(m.to), rankOf(m.from));
      b[capSq] = null;
    }
    if (m.castle) {
      const rank = me === WHITE ? 0 : 7;
      if (m.castle === "k") { b[idx(5, rank)] = b[idx(7, rank)]; b[idx(7, rank)] = null; }
      else { b[idx(3, rank)] = b[idx(0, rank)]; b[idx(0, rank)] = null; }
    }
    // update castling rights
    const rm = (c) => { this.castling = this.castling.replace(c, ""); };
    if (piece === "K") { rm("K"); rm("Q"); }
    if (piece === "k") { rm("k"); rm("q"); }
    if (m.from === idx(0, 0) || m.to === idx(0, 0)) rm("Q");
    if (m.from === idx(7, 0) || m.to === idx(7, 0)) rm("K");
    if (m.from === idx(0, 7) || m.to === idx(0, 7)) rm("q");
    if (m.from === idx(7, 7) || m.to === idx(7, 7)) rm("k");
    // en passant target
    this.ep = m.double ? idx(fileOf(m.from), (rankOf(m.from) + rankOf(m.to)) / 2) : -1;
    // clocks
    if (piece.toUpperCase() === "P" || m.captured) this.halfmove = 0; else this.halfmove++;
    if (me === BLACK) this.fullmove++;
    this.turnColor = me === WHITE ? BLACK : WHITE;
  };

  // Legal moves (optionally from one square name).
  MiniChess.prototype.moves = function (opts) {
    const onlyFrom = opts && opts.square != null ? idxOf(opts.square) : null;
    const pseudo = this._pseudo(onlyFrom);
    const me = this.turnColor;
    const legal = [];
    for (const m of pseudo) {
      const c = this.clone();
      c._apply(m);
      if (!c.inCheck(me)) {
        m.san = this._san(m, c);
        m.fromName = nameOf(m.from);
        m.toName = nameOf(m.to);
        legal.push(m);
      }
    }
    return legal;
  };

  MiniChess.prototype.legalDestinations = function (sq) {
    return this.moves({ square: sq }).map((m) => ({ to: nameOf(m.to), promotion: m.promotion }));
  };

  MiniChess.prototype.isLegal = function (from, to, promo) {
    return this.moves({ square: from }).some((m) =>
      nameOf(m.to) === to && (promo ? m.promotion === promo : true));
  };

  // SAN for a move given the position AFTER it was applied (post) for check/mate marks.
  MiniChess.prototype._san = function (m, post) {
    if (m.castle === "k") return "O-O" + this._checkSuffix(post);
    if (m.castle === "q") return "O-O-O" + this._checkSuffix(post);
    const piece = this.board[m.from];
    const type = piece.toUpperCase();
    const to = nameOf(m.to);
    const isCapture = !!m.captured;
    let san = "";
    if (type === "P") {
      if (isCapture) san += FILES[fileOf(m.from)] + "x";
      san += to;
      if (m.promotion) san += "=" + m.promotion.toUpperCase();
    } else {
      san += type;
      // disambiguation
      const sameTarget = this._pseudo(null).filter((x) =>
        x.to === m.to && x.from !== m.from && this.board[x.from] &&
        this.board[x.from].toUpperCase() === type && colorOf(this.board[x.from]) === this.turnColor);
      // keep only legal ones
      const rivals = sameTarget.filter((x) => { const c = this.clone(); c._apply(x); return !c.inCheck(this.turnColor); });
      if (rivals.length) {
        const sameFile = rivals.some((x) => fileOf(x.from) === fileOf(m.from));
        const sameRank = rivals.some((x) => rankOf(x.from) === rankOf(m.from));
        if (!sameFile) san += FILES[fileOf(m.from)];
        else if (!sameRank) san += (rankOf(m.from) + 1);
        else san += nameOf(m.from);
      }
      if (isCapture) san += "x";
      san += to;
    }
    return san + this._checkSuffix(post);
  };

  MiniChess.prototype._checkSuffix = function (post) {
    if (!post.inCheck(post.turnColor)) return "";
    return post.moves().length === 0 ? "#" : "+";
  };

  // Apply a move given as UCI string ('e2e4', 'e7e8q') or {from,to,promotion}.
  MiniChess.prototype.move = function (mv) {
    let from, to, promo = null;
    if (typeof mv === "string") {
      from = mv.slice(0, 2); to = mv.slice(2, 4); promo = mv[4] ? mv[4].toLowerCase() : null;
    } else { from = mv.from; to = mv.to; promo = mv.promotion || null; }
    const cand = this.moves({ square: from }).find((m) =>
      nameOf(m.to) === to && (promo ? m.promotion === promo : (m.promotion ? m.promotion === "q" : true)));
    if (!cand) return null;
    this._apply(cand);
    return cand;
  };

  // Apply a move given in SAN (matches generated SAN, ignoring +/#/!/? decorations).
  MiniChess.prototype.moveSan = function (san) {
    const norm = (s) => s.replace(/[+#!?]/g, "").replace(/0/g, "O");
    const target = norm(san);
    const cand = this.moves().find((m) => norm(m.san) === target);
    if (!cand) return null;
    this._apply(cand);
    return cand;
  };

  MiniChess.prototype.isCheckmate = function () { return this.inCheck() && this.moves().length === 0; };
  MiniChess.prototype.isStalemate = function () { return !this.inCheck() && this.moves().length === 0; };
  MiniChess.prototype.isGameOver = function () { return this.moves().length === 0; };

  // expose helpers too
  MiniChess.nameOf = nameOf;
  MiniChess.idxOf = idxOf;

  window.MiniChess = MiniChess;
})();
