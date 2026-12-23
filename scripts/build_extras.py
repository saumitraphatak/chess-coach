#!/usr/bin/env python3
"""
Build data/extras.json and site/extras-data.js powering 5 new Chess Coach features:
  1. Play Your Own Ghost (era-specific Saumitra bots: 2021, 2023, 2025, 2026)
  2. Find Your Own Brilliance (Stockfish-verified winning tactics from your own wins)
  3. Chess DNA & 8x8 Board Heatmaps (spatial checkmate/capture/blunder maps + 6-axis radar)
  4. Rivals & Nemesis Board (most played, nemeses, favorites, highest scalps + replays)
  5. Career Wrapped (2020-2026 & All-Time year-in-review timelines + signature wins)
"""
import json
import os
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone

import chess
import chess.engine

USERNAME = "saumitraphatak"
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
SITE_DIR = os.path.join(BASE_DIR, "site")
SF_PATH = os.path.join(BASE_DIR, "bin", "stockfish")

ECO_URL_RE = re.compile(r'/openings/([^"\s]+)')
PIECE_VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
DRAW_RESULTS = {"agreed", "repetition", "stalemate", "insufficient", "timevsinsufficient", "50move"}
STD_TC = ("rapid", "blitz", "bullet")
AVG_MIN_BY_TC = {"rapid": 14.0, "blitz": 5.5, "bullet": 1.8}


def clean_opening(eco_url, eco_code):
    if eco_url:
        m = ECO_URL_RE.search(eco_url)
        if m:
            parts = m.group(1).split("-")
            name = []
            for p in parts:
                if re.match(r'^\d+\.', p) or re.match(r'^\d+\.\.\.', p):
                    break
                name.append(p)
            if name:
                return " ".join(name).strip()
    return eco_code or "Unknown Opening"


def parse_san_moves(pgn):
    lines = [ln.strip() for ln in pgn.splitlines() if ln.strip() and not ln.startswith("[")]
    text = " ".join(lines)
    text = re.sub(r'\{[^}]*\}', ' ', text)
    text = re.sub(r'\([^)]*\)', ' ', text)
    text = re.sub(r'\d+\.{1,3}', ' ', text)
    out = []
    for t in text.split():
        if t in ("1-0", "0-1", "1/2-1/2", "*"):
            break
        if t.startswith("$"):
            continue
        out.append(t)
    return out


def book_key(board):
    parts = board.fen().split(" ")
    return parts[0] + " " + parts[1]


def clamp(v, lo=15, hi=99):
    return int(round(max(lo, min(hi, v))))


def load_games():
    with open(os.path.join(DATA_DIR, "all_games.json")) as f:
        raw = json.load(f)
    games = []
    for g in raw:
        if g.get("rules") != "chess":
            continue
        tc = g.get("time_class", "")
        if tc not in STD_TC:
            continue
        w = g.get("white", {})
        b = g.get("black", {})
        if (w.get("username") or "").lower() == USERNAME:
            color, me, opp = "white", w, b
        elif (b.get("username") or "").lower() == USERNAME:
            color, me, opp = "black", b, w
        else:
            continue
        pgn = g.get("pgn", "")
        if not pgn:
            continue
        moves = parse_san_moves(pgn)
        full_moves = (len(moves) + 1) // 2
        my_res = me.get("result", "")
        opp_res = opp.get("result", "")
        if my_res == "win":
            outcome = "win"
            pts = 1.0
        elif my_res in DRAW_RESULTS:
            outcome = "draw"
            pts = 0.5
        else:
            outcome = "loss"
            pts = 0.0

        end_time = g.get("end_time", 0)
        dt = datetime.fromtimestamp(end_time, tz=timezone.utc) if end_time else None
        year = dt.year if dt else 0
        date_str = dt.strftime("%Y-%m-%d") if dt else ""
        month_str = dt.strftime("%Y-%m") if dt else ""

        eco_m = re.search(r'\[ECO\s+"([^"]+)"\]', pgn)
        eco_url_m = re.search(r'\[ECOUrl\s+"([^"]+)"\]', pgn)
        eco = eco_m.group(1) if eco_m else ""
        opening = clean_opening(eco_url_m.group(1) if eco_url_m else g.get("eco", ""), eco)

        acc = g.get("accuracies", {})
        my_acc = round(acc.get(color), 1) if isinstance(acc, dict) and acc.get(color) is not None else None

        # Castling detection from SAN
        my_moves = moves[0::2] if color == "white" else moves[1::2]
        castled = "O-O" in my_moves or "O-O-O" in my_moves or "O-O+" in my_moves or "O-O-O+" in my_moves

        games.append({
            "url": g.get("url", ""),
            "tc": tc,
            "color": color,
            "my_rating": me.get("rating", 0) or 0,
            "opponent": opp.get("username", "Opponent") or "Opponent",
            "opp_rating": opp.get("rating", 0) or 0,
            "outcome": outcome,
            "pts": pts,
            "my_res": my_res,
            "opp_res": opp_res,
            "my_acc": my_acc,
            "full_moves": full_moves,
            "moves": moves,
            "eco": eco,
            "opening": opening,
            "year": year,
            "date": date_str,
            "month": month_str,
            "end_time": end_time,
            "castled": castled,
        })
    games.sort(key=lambda x: x["end_time"])
    return games


def extract_style_vector(yg):
    """Extract authentic player Style DNA vector from a list of games."""
    n = 0
    castle_k = castle_q = early_q = total_moves = 0
    checks = captures = total_my_moves = mates_won = wins = 0
    long_games = 0
    long_pts = 0.0
    bish_caps = knight_caps = 0

    for g in yg:
        mvs = g["moves"]
        if len(mvs) < 6:
            continue
        n += 1
        my_start = 0 if g["color"] == "white" else 1
        total_moves += (len(mvs) + 1) // 2
        castled = False
        saw_early_q = False
        for i in range(my_start, len(mvs), 2):
            s = mvs[i]
            total_my_moves += 1
            if not castled:
                if s.startswith("O-O-O"):
                    castle_q += 1
                    castled = True
                elif s.startswith("O-O"):
                    castle_k += 1
                    castled = True
            if i < 12 and s.startswith("Q"):
                saw_early_q = True
            if "+" in s or "#" in s:
                checks += 1
            if "x" in s:
                captures += 1
                if s.startswith("B"):
                    bish_caps += 1
                elif s.startswith("N"):
                    knight_caps += 1
        if saw_early_q:
            early_q += 1
        if g["outcome"] == "win":
            wins += 1
            if g["opp_res"] == "checkmated" or (mvs and "#" in mvs[-1]):
                mates_won += 1
        if g["full_moves"] >= 36:
            long_games += 1
            long_pts += g["pts"]

    if not n:
        return {
            "aggression": 50, "tradeAppetite": 50, "castleRate": 72,
            "castleSide": "K", "queensidePct": 12, "earlyQueen": 15,
            "endgameGrit": 50, "bishopPref": 0, "avgMoves": 34,
            "archetype": "Balanced Tactician",
        }

    castle_total = castle_k + castle_q
    castle_rate = clamp((100.0 * castle_total) / n, 10, 99)
    queenside_pct = clamp((100.0 * castle_q) / castle_total, 0, 100) if castle_total else 0
    castle_side = "none" if castle_rate < 50 else ("Q" if queenside_pct >= 26 else ("mixed" if queenside_pct >= 14 else "K"))
    early_queen = clamp((100.0 * early_q) / n, 0, 100)
    avg_moves = int(round(total_moves / n))
    check_rate = checks / max(total_my_moves, 1)
    cap_rate = captures / max(total_my_moves, 1)
    mate_rate = mates_won / max(wins, 1)
    long_score = (100.0 * long_pts / long_games) if long_games >= 5 else 50.0

    aggression = clamp(28 + check_rate * 260 + mate_rate * 48 + early_queen * 0.25 - (avg_moves - 34) * 0.5, 18, 95)
    endgame_grit = clamp(long_score * 1.15 + (avg_moves - 30) * 0.9, 20, 95)
    trade_appetite = clamp(32 + (avg_moves - 28) * 1.3 + (long_score - 48) * 0.7 + (cap_rate - 0.20) * 60, 18, 92)
    total_minor = bish_caps + knight_caps
    bishop_pref = clamp(((bish_caps - knight_caps) / total_minor) * 110, -45, 45) if total_minor >= 10 else 0

    archetype = "Balanced Tactician"
    if aggression >= 65 and trade_appetite < 52:
        archetype = "Relentless Attacker"
    elif trade_appetite >= 62 and endgame_grit >= 60:
        archetype = "Endgame Grinder"
    elif castle_side == "Q" or queenside_pct >= 24:
        archetype = "Opposite-Side Fighter"
    elif aggression <= 42 and castle_rate >= 72:
        archetype = "Solid Positional Player"
    elif early_queen >= 26:
        archetype = "Tricky Gambit Hunter"

    return {
        "aggression": aggression,
        "tradeAppetite": trade_appetite,
        "castleRate": castle_rate,
        "castleSide": castle_side,
        "queensidePct": queenside_pct,
        "earlyQueen": early_queen,
        "endgameGrit": endgame_grit,
        "bishopPref": bishop_pref,
        "avgMoves": avg_moves,
        "archetype": archetype,
    }


def build_ghosts(games):
    eras = [
        (2021, "saumitra_2021", "2021 Saumitra", "Early Climb", "Sharp, scrappy 1500s chess with early French & QGD battles."),
        (2023, "saumitra_2023", "2023 Saumitra", "1800 Breakthrough", "Solid 1. d4 / Sicilian structures as you broke into the 1800s."),
        (2025, "saumitra_2025", "Peak 2025 Saumitra", "2050+ Peak Form", "Your peak 2091 Rapid era—lethal 1. c4 English & relentless endgames."),
        (2026, "saumitra_2026", "2026 Saumitra", "Current Form", "Your latest repertoire and tactical habits from 2026."),
    ]
    out = []
    for yr, gid, name, era_label, tagline in eras:
        yg = [g for g in games if g["year"] == yr]
        if not yg:
            continue
        rapid_ratings = sorted(g["my_rating"] for g in yg if g["tc"] == "rapid" and g["my_rating"] > 0)
        all_ratings = sorted(g["my_rating"] for g in yg if g["my_rating"] > 0)
        if yr == 2025 and rapid_ratings:
            rating = rapid_ratings[int(len(rapid_ratings) * 0.85)]
        elif rapid_ratings:
            rating = rapid_ratings[len(rapid_ratings) // 2]
        else:
            rating = all_ratings[len(all_ratings) // 2] if all_ratings else 1500

        w = sum(1 for g in yg if g["outcome"] == "win")
        d = sum(1 for g in yg if g["outcome"] == "draw")
        l = sum(1 for g in yg if g["outcome"] == "loss")
        ops = Counter(g["opening"] for g in yg if g["opening"] and g["opening"] != "Unknown Opening")
        top_openings = [k for k, _ in ops.most_common(3)]

        # Build deep opening book from Rapid + Blitz games (up to 700 games, 20 plies = 10 full moves!)
        book_games = [g for g in yg if g["tc"] in ("rapid", "blitz") and len(g["moves"]) >= 8][-700:]
        raw_book = defaultdict(Counter)
        for g in book_games:
            board = chess.Board()
            my_turn = chess.WHITE if g["color"] == "white" else chess.BLACK
            for san in g["moves"][:20]:
                k = book_key(board)
                try:
                    mv = board.parse_san(san)
                except Exception:
                    break
                if board.turn == my_turn:
                    raw_book[k][mv.uci()] += 1
                board.push(mv)

        # Keep top 460 most-visited book positions, top 4 moves per position
        ranked_keys = sorted(raw_book.items(), key=lambda kv: sum(kv[1].values()), reverse=True)[:460]
        book = {k: dict(cnt.most_common(4)) for k, cnt in ranked_keys if sum(cnt.values()) >= 2}

        style = extract_style_vector(yg)

        # Era-calibrated strength params for bots.js
        if rating >= 2000:
            params = {"depth": 3, "qDepth": 3, "blunder": 0.015, "temp": 10, "maxSlipCp": 160}
        elif rating >= 1850:
            params = {"depth": 2, "qDepth": 4, "blunder": 0.03, "temp": 20, "maxSlipCp": 240}
        elif rating >= 1700:
            params = {"depth": 2, "qDepth": 3, "blunder": 0.055, "temp": 34, "maxSlipCp": 340}
        else:
            params = {"depth": 2, "qDepth": 2, "blunder": 0.09, "temp": 55, "maxSlipCp": 460}

        out.append({
            "id": gid,
            "username": gid,
            "display": name,
            "name": name,
            "year": yr,
            "era": era_label,
            "tagline": tagline,
            "flag": "👻",
            "rating": int(rating),
            "gamesUsed": len(yg),
            "record": {"w": w, "d": d, "l": l},
            "topOpenings": top_openings,
            "bookPositions": len(book),
            "params": params,
            "style": style,
            "book": book,
        })
    return out


def build_brilliance(games):
    """Extract & Stockfish-verify decisive winning moves from Saumitra's own victories."""
    candidates = []
    # Prioritize checkmate/resign wins against strong opponents
    wins = [
        g for g in games
        if g["outcome"] == "win"
        and g["opp_res"] in ("checkmated", "resigned")
        and 12 <= g["full_moves"] <= 55
        and g["opp_rating"] >= 1650
    ]
    wins.sort(key=lambda x: ((x["my_acc"] or 76) * 6 + x["opp_rating"] + (90 if x["opp_res"] == "checkmated" else 0)), reverse=True)

    # Mine candidate positions: pre-mate blows, sacrifices, sharp winning captures/checks
    seen_urls = set()
    for g in wins[:450]:
        if len(candidates) >= 110:
            break
        board = chess.Board()
        my_col = chess.WHITE if g["color"] == "white" else chess.BLACK
        moves = []
        ok = True
        for san in g["moves"]:
            try:
                mv = board.parse_san(san)
                moves.append((board.fen(), mv, san, board.copy()))
                board.push(mv)
            except Exception:
                ok = False
                break
        if not ok or len(moves) < 16:
            continue

        # Look for sharpest moments in the second half of the game (ply 14 .. end-2)
        best_cand = None
        for idx in range(14, len(moves) - 1):
            fen_before, mv, san, b_before = moves[idx]
            if b_before.turn != my_col:
                continue
            # Skip trivial recaptures or mate-in-1 (we want mate-in-2/3 or tactical shots/sacrifices!)
            b_after = b_before.copy()
            b_after.push(mv)
            if b_after.is_checkmate():
                continue  # skip mate-in-1 (too easy)

            piece = b_before.piece_at(mv.from_square)
            captured = b_before.piece_at(mv.to_square)
            is_check = b_after.is_check()
            is_sac = False
            if piece and piece.piece_type in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT):
                attackers = b_after.attackers(not my_col, mv.to_square)
                if attackers:
                    min_att = min(PIECE_VAL[b_after.piece_at(sq).piece_type] for sq in attackers if b_after.piece_at(sq))
                    cap_val = PIECE_VAL[captured.piece_type] if captured else 0
                    if PIECE_VAL[piece.piece_type] > min_att and PIECE_VAL[piece.piece_type] > cap_val + 1:
                        is_sac = True

            # Pre-mate blow (2 to 4 plies before checkmate)
            is_premate = (g["opp_res"] == "checkmated" and (len(moves) - 1 - idx) in (2, 4))

            if is_sac or is_premate or (is_check and idx >= len(moves) - 8):
                score = (100 if is_sac else 0) + (60 if is_premate else 0) + (30 if is_check else 0)
                if best_cand is None or score > best_cand[0]:
                    pv_san = [m[2] for m in moves[idx:idx + 6]]
                    motif = "Sacrificial Strike" if is_sac else ("Forced Mate Sequence" if is_premate else "Winning Tactical Blow")
                    best_cand = (score, idx, fen_before, mv.uci(), san, pv_san, motif)

        if best_cand and g["url"] not in seen_urls:
            seen_urls.add(g["url"])
            _, idx, fen_before, uci, san, pv_san, motif = best_cand
            candidates.append({
                "fen": fen_before,
                "color": g["color"],
                "played_uci": uci,
                "played_san": san,
                "pv_san": pv_san,
                "motif": motif,
                "move_number": (idx // 2) + 1,
                "date": g["date"],
                "year": g["year"],
                "tc": g["tc"],
                "my_rating": g["my_rating"],
                "opponent": g["opponent"],
                "opp_rating": g["opp_rating"],
                "opening": g["opening"],
                "end_reason": g["opp_res"],
                "url": g["url"],
            })

    # Verify with Stockfish 19 (MultiPV=2, depth 10) so the played move is genuinely decisive & unique
    verified = []
    if os.path.exists(SF_PATH):
        engine = chess.engine.SimpleEngine.popen_uci(SF_PATH)
        engine.configure({"Threads": 2, "Hash": 64})
        try:
            for c in candidates:
                if len(verified) >= 36:
                    break
                b = chess.Board(c["fen"])
                info = engine.analyse(b, chess.engine.Limit(depth=10), multipv=2)
                if not info:
                    continue
                top1 = info[0]
                pv1 = top1.get("pv", [])
                if not pv1:
                    continue
                best_uci = pv1[0].uci()
                sc1 = top1["score"].pov(b.turn)
                cp1 = sc1.score(mate_score=10000)
                if cp1 is None or cp1 < 220:
                    continue

                # Require played move to match SF #1 (or also be forced mate / within 35cp)
                if c["played_uci"] != best_uci:
                    # Check if played move is also forced mate
                    b_test = b.copy()
                    b_test.push_uci(c["played_uci"])
                    info_p = engine.analyse(b_test, chess.engine.Limit(depth=8))
                    scp = info_p["score"].pov(b.turn).score(mate_score=10000)
                    if scp is None or (cp1 - scp) > 35:
                        continue

                # Ensure uniqueness: 2nd best move must be meaningfully worse (or missing mate)
                gap = 999
                if len(info) > 1:
                    cp2 = info[1]["score"].pov(b.turn).score(mate_score=10000)
                    if cp2 is not None:
                        gap = cp1 - cp2
                if gap < 160 and not sc1.is_mate():
                    continue

                eval_str = f"#{abs(sc1.mate())}" if sc1.is_mate() else f"+{cp1 / 100:.1f}"
                if sc1.is_mate() and c["motif"] == "Winning Tactical Blow":
                    c["motif"] = "Forced Mate Sequence"

                verified.append({
                    "id": len(verified) + 1,
                    "fen": c["fen"],
                    "color": c["color"],
                    "best_uci": c["played_uci"],
                    "best_san": c["played_san"],
                    "pv_san": c["pv_san"],
                    "motif": c["motif"],
                    "eval_str": eval_str,
                    "move_number": c["move_number"],
                    "date": c["date"],
                    "year": c["year"],
                    "tc": c["tc"],
                    "my_rating": c["my_rating"],
                    "opponent": c["opponent"],
                    "opp_rating": c["opp_rating"],
                    "opening": c["opening"],
                    "headline": f"{c['motif']} vs {c['opponent']} ({c['opp_rating']})",
                    "story": f"On {c['date']} ({c['tc'].title()}, {c['my_rating']} vs {c['opp_rating']}), you found a Stockfish-approved {c['motif'].lower()} on move {c['move_number']} (eval {eval_str}). Can you spot your own brilliance again?",
                    "url": c["url"],
                })
        finally:
            engine.quit()
    print(f"Verified {len(verified)} Brilliance puzzles from {len(candidates)} candidates.", flush=True)
    return verified


def build_dna(games, sf_data):
    """Build 8x8 spatial board heatmaps + piece stats + 6-axis Chess DNA Radar (All-Time + 2020-2026)."""
    mate_delivered = [0] * 64
    mate_suffered = [0] * 64
    captures_made = [0] * 64
    blunder_squares = [0] * 64
    mate_by_piece = Counter()
    captures_by_piece = Counter()

    # Blunder destination squares from Stockfish puzzles
    for pz in sf_data.get("puzzles", []):
        uci = pz.get("played_uci", "")
        if len(uci) >= 4:
            try:
                sq = chess.parse_square(uci[2:4])
                blunder_squares[sq] += 1
            except Exception:
                pass

    # 1) All checkmate games -> exact king square & mating piece
    mate_games = [g for g in games if g["opp_res"] == "checkmated" or g["my_res"] == "checkmated"]
    for g in mate_games:
        board = chess.Board()
        my_col = chess.WHITE if g["color"] == "white" else chess.BLACK
        last_mv = None
        last_piece = None
        ok = True
        for san in g["moves"]:
            try:
                mv = board.parse_san(san)
                last_piece = board.piece_at(mv.from_square)
                last_mv = mv
                board.push(mv)
            except Exception:
                ok = False
                break
        if not ok or not board.is_checkmate():
            continue
        loser_king = board.king(board.turn)
        if loser_king is None:
            continue
        if g["outcome"] == "win":
            mate_delivered[loser_king] += 1
            if last_piece:
                pt = last_mv.promotion if (last_mv and last_mv.promotion) else last_piece.piece_type
                mate_by_piece[chess.piece_symbol(pt).upper()] += 1
        elif g["outcome"] == "loss":
            mate_suffered[loser_king] += 1

    # 2) Stratified sample of 1,400 games (up to 200 per year) for capture hotspots & piece capture counts
    by_year = defaultdict(list)
    for g in games:
        if 2020 <= g["year"] <= 2026:
            by_year[g["year"]].append(g)
    sampled = []
    for yr in sorted(by_year.keys()):
        yg = by_year[yr]
        step = max(1, len(yg) // 200)
        sampled.extend(yg[::step][:200])

    for g in sampled:
        board = chess.Board()
        my_col = chess.WHITE if g["color"] == "white" else chess.BLACK
        for san in g["moves"]:
            try:
                mv = board.parse_san(san)
            except Exception:
                break
            if board.turn == my_col and board.is_capture(mv):
                captures_made[mv.to_square] += 1
                p = board.piece_at(mv.from_square)
                if p:
                    captures_by_piece[chess.piece_symbol(p.piece_type).upper()] += 1
            board.push(mv)

    # 3) 6-Axis Chess DNA Radar for All-Time + each year 2020-2026
    def compute_radar(subset):
        n = max(len(subset), 1)
        wins = [g for g in subset if g["outcome"] == "win"]
        losses = [g for g in subset if g["outcome"] == "loss"]
        # Opening Prep: survival past move 20 + score rate in 20-35 move games
        short_losses = sum(1 for g in losses if g["full_moves"] <= 20)
        opening_score = clamp(92 - (short_losses / n) * 260)
        # Tactical Sharpness: checkmate % of wins + quick-win rate
        mate_wins = sum(1 for g in wins if g["opp_res"] == "checkmated")
        quick_wins = sum(1 for g in wins if g["full_moves"] <= 25)
        tactics_score = clamp(42 + (mate_wins / max(len(wins), 1)) * 75 + (quick_wins / max(len(wins), 1)) * 45)
        # Endgame Grit: score rate in 36+ move games
        long_g = [g for g in subset if g["full_moves"] >= 36]
        long_rate = (sum(g["pts"] for g in long_g) / max(len(long_g), 1)) * 100
        endgame_score = clamp((long_rate - 30) * 2.1 + 35)
        # King Safety: castling rate
        castle_pct = (sum(1 for g in subset if g["castled"]) / n) * 100
        king_safety = clamp(castle_pct * 1.15 - 12)
        # Clock Discipline: inverse of timeout loss %
        timeout_losses = sum(1 for g in losses if g["my_res"] == "timeout")
        to_pct = (timeout_losses / max(len(losses), 1)) * 100
        clock_score = clamp(96 - to_pct * 2.1)
        # Tilt Resilience: score rate in games played within 30 min after a loss
        after_loss_pts, after_loss_n = 0.0, 0
        for i in range(1, len(subset)):
            prev, cur = subset[i - 1], subset[i]
            if cur["tc"] == prev["tc"] and 0 < (cur["end_time"] - prev["end_time"]) <= 1800 and prev["outcome"] == "loss":
                after_loss_pts += cur["pts"]
                after_loss_n += 1
        res_rate = (after_loss_pts / max(after_loss_n, 1)) * 100 if after_loss_n >= 10 else 50.0
        resilience = clamp((res_rate - 35) * 2.6 + 38)

        return {
            "games": len(subset),
            "axes": [
                {"key": "opening", "label": "Opening Prep", "value": opening_score},
                {"key": "tactics", "label": "Tactical Sharpness", "value": tactics_score},
                {"key": "endgame", "label": "Endgame Grit", "value": endgame_score},
                {"key": "king_safety", "label": "King Safety", "value": king_safety},
                {"key": "clock", "label": "Clock Discipline", "value": clock_score},
                {"key": "resilience", "label": "Tilt Resilience", "value": resilience},
            ],
        }

    radar = {"all": compute_radar(games)}
    for yr in sorted(by_year.keys()):
        radar[str(yr)] = compute_radar(by_year[yr])

    def top_sq(arr):
        mx = max(arr)
        idx = arr.index(mx) if mx > 0 else 0
        return {"square": chess.square_name(idx), "count": mx}

    return {
        "sampled_games": len(sampled),
        "total_mates_delivered": sum(mate_delivered),
        "total_mates_suffered": sum(mate_suffered),
        "heatmaps": {
            "mate_delivered": mate_delivered,
            "mate_suffered": mate_suffered,
            "captures_made": captures_made,
            "blunder_squares": blunder_squares,
        },
        "highlights": {
            "top_mate_sq": top_sq(mate_delivered),
            "top_mated_sq": top_sq(mate_suffered),
            "top_capture_sq": top_sq(captures_made),
            "top_blunder_sq": top_sq(blunder_squares),
        },
        "pieces": {
            "mate_by_piece": dict(mate_by_piece.most_common()),
            "captures_by_piece": dict(captures_by_piece.most_common()),
        },
        "radar": radar,
    }


def build_rivals(games):
    by_opp = defaultdict(list)
    for g in games:
        by_opp[g["opponent"].lower()].append(g)

    def summarize_rival(opp_games):
        opp_name = opp_games[-1]["opponent"]
        n = len(opp_games)
        w = sum(1 for g in opp_games if g["outcome"] == "win")
        d = sum(1 for g in opp_games if g["outcome"] == "draw")
        l = sum(1 for g in opp_games if g["outcome"] == "loss")
        score = round(((w + 0.5 * d) / n) * 100, 1)
        avg_opp = round(sum(g["opp_rating"] for g in opp_games) / n)
        ops = Counter(g["opening"] for g in opp_games if g["opening"])
        top_op = ops.most_common(1)[0][0] if ops else ""
        tcs = Counter(g["tc"] for g in opp_games)
        top_tc = tcs.most_common(1)[0][0]

        # Pick best replayable game (prefer a win by checkmate/resign, else longest game)
        wins = [g for g in opp_games if g["outcome"] == "win" and len(g["moves"]) >= 16]
        pick = max(wins, key=lambda x: (x["opp_res"] == "checkmated", x["full_moves"])) if wins else max(opp_games, key=lambda x: x["full_moves"])
        return {
            "opponent": opp_name,
            "games": n,
            "w": w,
            "d": d,
            "l": l,
            "score_rate": score,
            "avg_opp_rating": avg_opp,
            "top_tc": top_tc,
            "top_opening": top_op,
            "first_date": opp_games[0]["date"],
            "last_date": opp_games[-1]["date"],
            "sample_game": {
                "date": pick["date"],
                "tc": pick["tc"],
                "color": pick["color"],
                "my_rating": pick["my_rating"],
                "opp_rating": pick["opp_rating"],
                "outcome": pick["outcome"],
                "end_reason": pick["opp_res"] if pick["outcome"] == "win" else pick["my_res"],
                "opening": pick["opening"],
                "url": pick["url"],
                "moves": pick["moves"],
            },
        }

    all_rivals = [summarize_rival(gs) for gs in by_opp.values() if len(gs) >= 2]
    most_played = sorted(all_rivals, key=lambda r: (r["games"], r["avg_opp_rating"]), reverse=True)[:15]
    nemeses = sorted([r for r in all_rivals if r["games"] >= 3 and r["score_rate"] < 46.0], key=lambda r: (r["score_rate"], -r["games"]))[:12]
    favorites = sorted([r for r in all_rivals if r["games"] >= 3 and r["score_rate"] > 58.0], key=lambda r: (-r["score_rate"], -r["games"]))[:12]

    # Highest-rated scalps ever beaten
    wins = [g for g in games if g["outcome"] == "win" and g["opp_res"] in ("checkmated", "resigned") and g["full_moves"] >= 14]
    wins.sort(key=lambda x: (x["opp_rating"], x["opp_rating"] - x["my_rating"]), reverse=True)
    scalps = []
    seen_s = set()
    for g in wins:
        k = g["opponent"].lower()
        if k in seen_s:
            continue
        seen_s.add(k)
        scalps.append({
            "opponent": g["opponent"],
            "opp_rating": g["opp_rating"],
            "my_rating": g["my_rating"],
            "diff": g["opp_rating"] - g["my_rating"],
            "date": g["date"],
            "tc": g["tc"],
            "opening": g["opening"],
            "sample_game": {
                "date": g["date"],
                "tc": g["tc"],
                "color": g["color"],
                "my_rating": g["my_rating"],
                "opp_rating": g["opp_rating"],
                "outcome": "win",
                "end_reason": g["opp_res"],
                "opening": g["opening"],
                "url": g["url"],
                "moves": g["moves"],
            },
        })
        if len(scalps) >= 12:
            break

    return {
        "unique_opponents": len(by_opp),
        "repeat_opponents": len(all_rivals),
        "most_played": most_played,
        "nemeses": nemeses,
        "favorites": favorites,
        "scalps": scalps,
    }


def build_wrapped(games):
    def summarize_period(subset, label):
        n = len(subset)
        if not n:
            return None
        w = sum(1 for g in subset if g["outcome"] == "win")
        d = sum(1 for g in subset if g["outcome"] == "draw")
        l = sum(1 for g in subset if g["outcome"] == "loss")
        score_rate = round(((w + 0.5 * d) / n) * 100, 1)
        fmts = Counter(g["tc"] for g in subset)

        peaks = {}
        for tc in STD_TC:
            rs = [g["my_rating"] for g in subset if g["tc"] == tc and g["my_rating"] > 0]
            peaks[tc] = max(rs) if rs else None
        rapid_rs = [g["my_rating"] for g in subset if g["tc"] == "rapid" and g["my_rating"] > 0]
        rapid_start = rapid_rs[0] if rapid_rs else None
        rapid_end = rapid_rs[-1] if rapid_rs else None

        # Longest win & loss streaks
        cur_w = max_w = cur_l = max_l = 0
        for g in subset:
            if g["outcome"] == "win":
                cur_w += 1
                cur_l = 0
                if cur_w > max_w:
                    max_w = cur_w
            elif g["outcome"] == "loss":
                cur_l += 1
                cur_w = 0
                if cur_l > max_l:
                    max_l = cur_l
            else:
                cur_w = cur_l = 0

        # Best single day (>= 5 games)
        by_day = defaultdict(list)
        for g in subset:
            if g["date"]:
                by_day[g["date"]].append(g)
        best_day = None
        for dt_s, dg in by_day.items():
            if len(dg) >= 5:
                dw = sum(1 for x in dg if x["outcome"] == "win")
                sr = round((sum(x["pts"] for x in dg) / len(dg)) * 100, 1)
                cand = (sr, dw, len(dg), dt_s)
                if best_day is None or cand > best_day:
                    best_day = cand
        best_day_obj = {"date": best_day[3], "wins": best_day[1], "games": best_day[2], "score_rate": best_day[0]} if best_day else None

        # Most active month
        by_month = Counter(g["month"] for g in subset if g["month"])
        top_month = by_month.most_common(1)[0] if by_month else ("", 0)

        # Favorite White & Black openings
        def top_op(col):
            cg = [g for g in subset if g["color"] == col and g["opening"] and g["opening"] != "Unknown Opening"]
            cnt = Counter(g["opening"] for g in cg)
            if not cnt:
                return None
            nm, c = cnt.most_common(1)[0]
            og = [g for g in cg if g["opening"] == nm]
            sr = round((sum(x["pts"] for x in og) / len(og)) * 100, 1)
            return {"name": nm, "games": c, "score_rate": sr}

        accs = [g["my_acc"] for g in subset if g["my_acc"] is not None]
        avg_acc = round(sum(accs) / len(accs), 1) if accs else None
        mates = sum(1 for g in subset if g["outcome"] == "win" and g["opp_res"] == "checkmated")
        total_moves = sum(g["full_moves"] for g in subset)
        est_hours = round(sum(AVG_MIN_BY_TC[g["tc"]] for g in subset) / 60.0)

        # Signature win of the period
        sig_cands = [g for g in subset if g["outcome"] == "win" and g["opp_res"] in ("checkmated", "resigned") and g["full_moves"] >= 16]
        sig_cands.sort(key=lambda x: ((x["my_acc"] or 76) * 7 + x["opp_rating"] + (80 if x["opp_res"] == "checkmated" else 0)), reverse=True)
        sig = sig_cands[0] if sig_cands else subset[-1]

        return {
            "label": label,
            "games": n,
            "w": w,
            "d": d,
            "l": l,
            "score_rate": score_rate,
            "formats": {"rapid": fmts["rapid"], "blitz": fmts["blitz"], "bullet": fmts["bullet"]},
            "peaks": peaks,
            "rapid_start": rapid_start,
            "rapid_end": rapid_end,
            "longest_win_streak": max_w,
            "longest_loss_streak": max_l,
            "best_day": best_day_obj,
            "most_active_month": {"month": top_month[0], "games": top_month[1]},
            "top_white_opening": top_op("white"),
            "top_black_opening": top_op("black"),
            "avg_acc": avg_acc,
            "checkmates_delivered": mates,
            "total_moves": total_moves,
            "est_hours": est_hours,
            "signature_game": {
                "date": sig["date"],
                "tc": sig["tc"],
                "color": sig["color"],
                "my_rating": sig["my_rating"],
                "opponent": sig["opponent"],
                "opp_rating": sig["opp_rating"],
                "my_acc": sig["my_acc"],
                "end_reason": sig["opp_res"],
                "opening": sig["opening"],
                "full_moves": sig["full_moves"],
                "url": sig["url"],
                "moves": sig["moves"],
            },
        }

    out = {"all": summarize_period(games, "All-Time (2020–2026)")}
    years = sorted({g["year"] for g in games if 2020 <= g["year"] <= 2026})
    for yr in years:
        out[str(yr)] = summarize_period([g for g in games if g["year"] == yr], str(yr))
    return {"years": [str(y) for y in years], "periods": out}


def main():
    print("Loading all_games.json...", flush=True)
    games = load_games()
    print(f"Loaded {len(games):,} standard games.", flush=True)

    with open(os.path.join(DATA_DIR, "stockfish_analysis.json")) as f:
        sf_data = json.load(f)

    print("1/5 Building Ghost Bots (2021, 2023, 2025, 2026)...", flush=True)
    ghosts = build_ghosts(games)
    for gh in ghosts:
        print(f"    {gh['name']}: rating {gh['rating']}, {gh['gamesUsed']} games, {gh['bookPositions']} book positions", flush=True)

    print("2/5 Mining & Stockfish-verifying Find Your Own Brilliance...", flush=True)
    brilliance = build_brilliance(games)

    print("3/5 Computing Chess DNA & 8x8 Board Heatmaps...", flush=True)
    dna = build_dna(games, sf_data)
    print(f"    Mates delivered: {dna['total_mates_delivered']} (top sq {dna['highlights']['top_mate_sq']}), suffered: {dna['total_mates_suffered']}", flush=True)

    print("4/5 Mining Rivals & Nemeses...", flush=True)
    rivals = build_rivals(games)
    print(f"    Unique opponents: {rivals['unique_opponents']:,}, repeat: {rivals['repeat_opponents']:,}, top rival: {rivals['most_played'][0]['opponent']} ({rivals['most_played'][0]['games']} games)", flush=True)

    print("5/5 Building Career Wrapped (2020-2026 + All-Time)...", flush=True)
    wrapped = build_wrapped(games)

    payload = {
        "ghosts": ghosts,
        "brilliance": brilliance,
        "dna": dna,
        "rivals": rivals,
        "wrapped": wrapped,
    }

    out_json = os.path.join(DATA_DIR, "extras.json")
    with open(out_json, "w") as f:
        json.dump(payload, f, indent=2)

    out_js = os.path.join(SITE_DIR, "extras-data.js")
    with open(out_js, "w") as f:
        f.write("window.CHESS_EXTRAS = ")
        json.dump(payload, f, separators=(",", ":"))
        f.write(";\n")

    print(f"Saved {out_json} and {out_js} ({os.path.getsize(out_js):,} bytes)", flush=True)


if __name__ == "__main__":
    main()
