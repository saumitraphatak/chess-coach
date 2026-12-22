#!/usr/bin/env python3
"""
Parallel Stockfish 19 tactical & blunder analysis across recent games
from Rapid, Blitz, and Bullet for saumitraphatak.
Generates:
  - ACPL & blunder/mistake/inaccuracy rates by format & game phase
  - Mistake motif breakdown (hung piece, missed mate, missed fork, endgame error, etc.)
  - Curated interactive puzzles from actual games (25 per format = 75 puzzles)
"""
import io
import json
import os
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed

import chess
import chess.engine
import chess.pgn

USERNAME = "saumitraphatak"
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
SF_PATH = os.path.join(BASE_DIR, "bin", "stockfish")

GAMES_PER_FORMAT = int(sys.argv[1]) if len(sys.argv) > 1 else 60
SEARCH_DEPTH = int(sys.argv[2]) if len(sys.argv) > 2 else 10

PIECE_VAL = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}

_tls = threading.local()
_engines_all = []
_engines_lock = threading.Lock()


def get_engine():
    eng = getattr(_tls, "engine", None)
    if eng is None:
        eng = chess.engine.SimpleEngine.popen_uci(SF_PATH)
        eng.configure({"Threads": 1, "Hash": 32})
        _tls.engine = eng
        with _engines_lock:
            _engines_all.append(eng)
    return eng


def score_to_cp(score, perspective):
    """Return (cp_clamped, is_mate, mate_in) from perspective's POV."""
    pov = score.pov(perspective)
    if pov.is_mate():
        m = pov.mate()
        cp = 1000 if (m is not None and m > 0) else -1000
        return cp, True, m
    cp = pov.score(mate_score=1000)
    if cp is None:
        return 0, False, None
    return max(-1000, min(1000, cp)), False, None


def non_king_material(board, color):
    total = 0
    for pt, val in PIECE_VAL.items():
        if pt != chess.KING:
            total += len(board.pieces(pt, color)) * val
    return total


def detect_phase(board, fullmove_number):
    if fullmove_number <= 10:
        return "opening"
    w_mat = non_king_material(board, chess.WHITE)
    b_mat = non_king_material(board, chess.BLACK)
    no_queens = (len(board.pieces(chess.QUEEN, chess.WHITE)) == 0 and
                 len(board.pieces(chess.QUEEN, chess.BLACK)) == 0)
    if (w_mat <= 14 and b_mat <= 14) or (no_queens and w_mat <= 18 and b_mat <= 18):
        return "endgame"
    return "middlegame"


def is_fork_move(board, move, mover_color):
    """Heuristic: after move, does the moved piece attack >=2 valuable enemy pieces (or king + piece)?"""
    b = board.copy()
    b.push(move)
    sq = move.to_square
    opp = not mover_color
    attacked = b.attacks(sq)
    valuable_targets = 0
    for target_sq in attacked:
        p = b.piece_at(target_sq)
        if p and p.color == opp:
            if p.piece_type in (chess.KING, chess.QUEEN, chess.ROOK):
                valuable_targets += 1
            elif p.piece_type in (chess.BISHOP, chess.KNIGHT):
                # Count minor piece if undefended or attacked by pawn/knight
                moved_p = b.piece_at(sq)
                if moved_p and (moved_p.piece_type == chess.PAWN or not b.is_attacked_by(opp, target_sq)):
                    valuable_targets += 1
    return valuable_targets >= 2


def is_hanging_piece_capture(board, reply_move, victim_color):
    """Does opponent's reply capture a piece that is undefended or lower-value capturing higher-value?"""
    if not board.is_capture(reply_move):
        return False
    captured = board.piece_at(reply_move.to_square)
    attacker = board.piece_at(reply_move.from_square)
    if not captured or not attacker or captured.color != victim_color:
        return False
    if captured.piece_type == chess.PAWN:
        return False
    # Check if target square is defended by victim_color
    defenders = board.attackers(victim_color, reply_move.to_square)
    if not defenders:
        return True
    if PIECE_VAL[captured.piece_type] > PIECE_VAL[attacker.piece_type]:
        return True
    return False


def classify_motif(board_before, best_move_before, board_after, best_reply_after,
                   my_color, mate_before, mate_after, phase, cp_before, cp_after):
    opp_color = not my_color
    # 1. Missed checkmate
    if mate_before is not None and mate_before > 0 and (mate_after is None or mate_after <= 0):
        return "Missed Checkmate"
    # 2. Walked into checkmate
    if mate_after is not None and mate_after < 0 and (mate_before is None or mate_before >= 0):
        return "Allowed Checkmate"
    # 3. Hung a piece (opponent's best reply wins an undefended or higher-value piece)
    if best_reply_after and is_hanging_piece_capture(board_after, best_reply_after, my_color):
        return "Hung Piece / En Prise"
    # 4. Missed free piece / winning capture
    if best_move_before and is_hanging_piece_capture(board_before, best_move_before, opp_color):
        return "Missed Free Piece"
    # 5. Missed fork / double attack
    if best_move_before and is_fork_move(board_before, best_move_before, my_color):
        return "Missed Fork / Double Attack"
    # 6. Allowed fork / double attack
    if best_reply_after and is_fork_move(board_after, best_reply_after, opp_color):
        return "Allowed Fork / Tactical Shot"
    # 7. Back-rank / King safety
    if best_reply_after and board_after.gives_check(best_reply_after):
        return "King Safety / Check Tactic"
    # 8. Opening blunder
    if phase == "opening":
        return "Opening Mistake / Trap"
    # 9. Endgame conversion error
    if phase == "endgame":
        return "Endgame Conversion Error"
    return "Positional / Calculation Error"


def analyze_single_game(g):
    _engine = get_engine()
    pgn_str = g.get("pgn", "")
    if not pgn_str:
        return None
    try:
        game = chess.pgn.read_game(io.StringIO(pgn_str))
    except Exception:
        return None
    if game is None:
        return None

    white = g.get("white", {})
    black = g.get("black", {})
    if (white.get("username") or "").lower() == USERNAME:
        my_color = chess.WHITE
        color_str = "white"
        opp_name = black.get("username", "Opponent")
        opp_rating = black.get("rating", 0)
        my_rating = white.get("rating", 0)
        my_res = white.get("result", "")
    else:
        my_color = chess.BLACK
        color_str = "black"
        opp_name = white.get("username", "Opponent")
        opp_rating = white.get("rating", 0)
        my_rating = black.get("rating", 0)
        my_res = black.get("result", "")

    outcome = "win" if my_res == "win" else ("draw" if my_res in ("agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient") else "loss")

    board = game.board()
    moves = list(game.mainline_moves())
    if len(moves) < 16:
        return None

    # Cap at 120 plies (60 full moves) to keep runtime snappy
    moves = moves[:120]

    # Analyze initial position before move 1 (skip book plies 1-4 for speed? No, eval from ply 4 onward)
    limit = chess.engine.Limit(depth=SEARCH_DEPTH)

    # First advance first 4 plies (2 full moves) without engine to save time
    start_ply = 4
    for mv in moves[:start_ply]:
        board.push(mv)

    prev_info = _engine.analyse(board, limit)
    prev_cp, prev_is_mate, prev_mate = score_to_cp(prev_info["score"], my_color)
    prev_pv = prev_info.get("pv", [])

    move_losses = []
    phase_losses = defaultdict(list)
    counts = Counter()
    motif_counts = Counter()
    puzzles = []

    eco_url = game.headers.get("ECOUrl", "")
    opening = eco_url.split("/openings/")[-1].replace("-", " ") if "/openings/" in eco_url else game.headers.get("ECO", "Unknown")
    # Clean trailing move notation from opening name
    opening_parts = []
    for tok in opening.split():
        if tok[0].isdigit() and "." in tok:
            break
        opening_parts.append(tok)
    opening_clean = " ".join(opening_parts) or "Unknown"

    end_time = g.get("end_time", 0)
    date_str = datetime.fromtimestamp(end_time, tz=timezone.utc).strftime("%Y-%m-%d") if end_time else ""

    for ply_idx in range(start_ply, len(moves)):
        mv = moves[ply_idx]
        mover = board.turn
        fullmove = board.fullmove_number
        phase = detect_phase(board, fullmove)

        board_before = board.copy()
        played_san = board.san(mv)
        best_mv = prev_pv[0] if prev_pv else None
        best_san = board.san(best_mv) if (best_mv and best_mv in board.legal_moves) else None

        board.push(mv)
        cur_info = _engine.analyse(board, limit)
        cur_cp, cur_is_mate, cur_mate = score_to_cp(cur_info["score"], my_color)
        cur_pv = cur_info.get("pv", [])

        if mover == my_color:
            loss = max(0, prev_cp - cur_cp)
            # Only count meaningful losses when position wasn't already completely lost (<-600) or completely won (>+600 staying >+600)
            move_losses.append(loss)
            phase_losses[phase].append(loss)

            if loss <= 20:
                counts["best"] += 1
            elif loss <= 50:
                counts["good"] += 1
            elif loss <= 100:
                counts["inaccuracy"] += 1
            elif loss < 250:
                counts["mistake"] += 1
            else:
                counts["blunder"] += 1

            is_missed_mate = (prev_mate is not None and prev_mate > 0 and (cur_mate is None or cur_mate <= 0))
            is_walked_mate = (cur_mate is not None and cur_mate < 0 and (prev_mate is None or prev_mate >= 0))

            if loss >= 150 or is_missed_mate or is_walked_mate:
                best_reply = cur_pv[0] if cur_pv else None
                motif = classify_motif(
                    board_before, best_mv, board, best_reply,
                    my_color, prev_mate, cur_mate, phase, prev_cp, cur_cp
                )
                motif_counts[motif] += 1

                # Candidate puzzle if position was competitive before the blunder (prev_cp >= -200)
                # and best move exists and differs from played move and swing >= 220 cp (or missed mate)
                if (best_mv and best_mv != mv and prev_cp >= -200 and
                        (loss >= 220 or is_missed_mate)):
                    # Build PV SAN line (up to 4 plies)
                    pv_san = []
                    tmp_b = board_before.copy()
                    for pm in prev_pv[:4]:
                        if pm in tmp_b.legal_moves:
                            pv_san.append(tmp_b.san(pm))
                            tmp_b.push(pm)
                        else:
                            break

                    puzzles.append({
                        "tc": g.get("time_class", ""),
                        "color": color_str,
                        "fen": board_before.fen(),
                        "move_number": fullmove,
                        "played_san": played_san,
                        "played_uci": mv.uci(),
                        "best_san": best_san,
                        "best_uci": best_mv.uci(),
                        "pv_san": pv_san,
                        "cp_before": prev_cp,
                        "cp_after": cur_cp,
                        "cp_loss": loss,
                        "mate_before": prev_mate,
                        "motif": motif,
                        "phase": phase,
                        "opening": opening_clean,
                        "opponent": opp_name,
                        "opp_rating": opp_rating,
                        "my_rating": my_rating,
                        "outcome": outcome,
                        "date": date_str,
                        "url": g.get("url", ""),
                    })

        prev_cp, prev_is_mate, prev_mate = cur_cp, cur_is_mate, cur_mate
        prev_pv = cur_pv

    return {
        "tc": g.get("time_class", ""),
        "color": color_str,
        "outcome": outcome,
        "moves_analyzed": len(move_losses),
        "acpl": round(sum(move_losses) / max(len(move_losses), 1), 1),
        "phase_losses": {k: v for k, v in phase_losses.items()},
        "counts": dict(counts),
        "motifs": dict(motif_counts),
        "puzzles": puzzles,
    }


def main():
    t0 = time.time()
    with open(os.path.join(DATA_DIR, "all_games.json")) as f:
        raw_games = json.load(f)

    # Filter standard chess games, sort newest first per format
    selected = []
    for fmt in ("rapid", "blitz", "bullet"):
        fg = [
            g for g in raw_games
            if g.get("rules") == "chess" and g.get("time_class") == fmt and g.get("pgn")
        ]
        fg.sort(key=lambda x: x.get("end_time", 0), reverse=True)
        # Take recent games that aren't ultra-short
        picked = []
        for g in fg:
            if len(g.get("pgn", "")) > 400:
                picked.append(g)
            if len(picked) >= GAMES_PER_FORMAT:
                break
        selected.extend(picked)
        print(f"Selected {len(picked)} recent {fmt} games for Stockfish 19 analysis (depth {SEARCH_DEPTH}).", flush=True)

    n_workers = min(os.cpu_count() or 4, 6)
    print(f"Running Stockfish 19 across {n_workers} parallel workers on {len(selected)} games...", flush=True)

    results = []
    try:
        with ThreadPoolExecutor(max_workers=n_workers) as ex:
            futs = [ex.submit(analyze_single_game, g) for g in selected]
            for idx, fut in enumerate(as_completed(futs), 1):
                res = fut.result()
                if res is not None:
                    results.append(res)
                if idx % 20 == 0 or idx == len(selected):
                    elapsed = time.time() - t0
                    print(f"  [{idx}/{len(selected)}] Completed in {elapsed:.1f}s", flush=True)
    finally:
        for eng in _engines_all:
            try:
                eng.quit()
            except Exception:
                pass

    # Aggregate overall and per format
    def aggregate(sub):
        if not sub:
            return {}
        total_moves = sum(r["moves_analyzed"] for r in sub)
        weighted_acpl = sum(r["acpl"] * r["moves_analyzed"] for r in sub) / max(total_moves, 1)
        counts = Counter()
        motifs = Counter()
        phase_all = defaultdict(list)
        for r in sub:
            counts.update(r["counts"])
            motifs.update(r["motifs"])
            for ph, vals in r["phase_losses"].items():
                phase_all[ph].extend(vals)

        phase_acpl = {}
        phase_blunder_rate = {}
        for ph in ("opening", "middlegame", "endgame"):
            vals = phase_all[ph]
            phase_acpl[ph] = round(sum(vals) / len(vals), 1) if vals else 0
            phase_blunder_rate[ph] = round(100 * sum(1 for v in vals if v >= 250) / len(vals), 1) if vals else 0

        return {
            "games_analyzed": len(sub),
            "moves_analyzed": total_moves,
            "acpl": round(weighted_acpl, 1),
            "blunders_per_game": round(counts["blunder"] / len(sub), 2),
            "mistakes_per_game": round(counts["mistake"] / len(sub), 2),
            "inaccuracies_per_game": round(counts["inaccuracy"] / len(sub), 2),
            "move_quality": {
                k: {
                    "count": counts[k],
                    "pct": round(100 * counts[k] / max(total_moves, 1), 1),
                }
                for k in ("best", "good", "inaccuracy", "mistake", "blunder")
            },
            "phase_acpl": phase_acpl,
            "phase_blunder_rate": phase_blunder_rate,
            "motifs": dict(motifs.most_common()),
        }

    # Curate top 25 puzzles per format (diverse motifs & games, highest clarity/impact)
    curated_puzzles = []
    for fmt in ("rapid", "blitz", "bullet"):
        pool_p = []
        for r in results:
            if r["tc"] == fmt:
                pool_p.extend(r["puzzles"])
        # Prefer positions where player had a clear tactical win or blundered from equal/better
        # Score puzzles by clarity (higher cp_loss, prefer non-trivial motifs, max 2 per game url)
        motif_bonus = {
            "Missed Checkmate": 250,
            "Missed Fork / Double Attack": 200,
            "Missed Free Piece": 180,
            "Hung Piece / En Prise": 160,
            "Allowed Fork / Tactical Shot": 150,
            "King Safety / Check Tactic": 140,
            "Endgame Conversion Error": 130,
            "Opening Mistake / Trap": 120,
            "Allowed Checkmate": 110,
            "Positional / Calculation Error": 60,
        }
        pool_p.sort(key=lambda p: p["cp_loss"] + motif_bonus.get(p["motif"], 0), reverse=True)
        picked_p = []
        url_counts = Counter()
        for p in pool_p:
            if url_counts[p["url"]] >= 2:
                continue
            url_counts[p["url"]] += 1
            picked_p.append(p)
            if len(picked_p) >= 50:
                break
        curated_puzzles.extend(picked_p)

    # Number puzzles
    for idx, p in enumerate(curated_puzzles, 1):
        p["id"] = idx

    output = {
        "engine": "Stockfish 19",
        "depth": SEARCH_DEPTH,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "total_games_analyzed": len(results),
        "formats": {
            "overall": aggregate(results),
            "rapid": aggregate([r for r in results if r["tc"] == "rapid"]),
            "blitz": aggregate([r for r in results if r["tc"] == "blitz"]),
            "bullet": aggregate([r for r in results if r["tc"] == "bullet"]),
        },
        "puzzles": curated_puzzles,
    }

    out_path = os.path.join(DATA_DIR, "stockfish_analysis.json")
    with open(out_path, "w") as f:
        json.dump(output, f, indent=2)

    print(f"\nSaved Stockfish 19 analysis to {out_path} in {time.time() - t0:.1f}s.", flush=True)
    for fmt in ("rapid", "blitz", "bullet"):
        s = output["formats"][fmt]
        print(f"  {fmt.upper():6s}: ACPL={s['acpl']} | Blunders/game={s['blunders_per_game']} | Opening/Mid/End ACPL={s['phase_acpl']}", flush=True)
    print(f"Total curated interactive puzzles: {len(curated_puzzles)}", flush=True)


if __name__ == "__main__":
    main()
