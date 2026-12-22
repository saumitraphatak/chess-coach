#!/usr/bin/env python3
"""
Mine all 12,844 standard Chess.com games for saumitraphatak to build a curated
'Hall of Fame & Game Theater' collection:
  - Giant Slayers (highest-rated opponents defeated)
  - Masterpieces (highest Chess.com accuracy wins, >= 20 moves)
  - Brutal Miniatures (checkmates in 10-20 moves)
  - Sacrificial Attacks (down >= 3 pts of material before delivering checkmate!)
  - Epic Endgame Grinds (55+ move wins)
  - Best Game of Every Year (2020-2026)
"""
import io
import json
import os
import re
from datetime import datetime, timezone

import chess
import chess.pgn

USERNAME = "saumitraphatak"
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
SITE_DIR = os.path.join(BASE_DIR, "site")

ECO_URL_RE = re.compile(r'/openings/([^"\s]+)')
PIECE_VAL = {
    chess.PAWN: 1,
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.KING: 0,
}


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


def material_diff(board, my_color):
    me = sum(len(board.pieces(pt, my_color)) * v for pt, v in PIECE_VAL.items())
    opp = sum(len(board.pieces(pt, not my_color)) * v for pt, v in PIECE_VAL.items())
    return me - opp


def check_sacrificial_mate(pgn, color_str):
    """Return (max_deficit, sac_ply, final_ply) if player was down >=3 material in the final 16 plies before mating."""
    try:
        game = chess.pgn.read_game(io.StringIO(pgn))
    except Exception:
        return None
    if not game:
        return None
    my_color = chess.WHITE if color_str == "white" else chess.BLACK
    board = game.board()
    moves = list(game.mainline_moves())
    if len(moves) < 16 or len(moves) > 110:
        return None
    diffs = []
    for mv in moves:
        board.push(mv)
        diffs.append(material_diff(board, my_color))
    if not board.is_checkmate():
        return None
    # Look at the last 14 plies before checkmate: was player down >= 3 points?
    window_start = max(10, len(diffs) - 16)
    min_diff = min(diffs[window_start:])
    if min_diff <= -3:
        # Find first ply in window where deficit reached <= -3
        sac_ply = next(i for i in range(window_start, len(diffs)) if diffs[i] <= -3)
        return (-min_diff, sac_ply + 1, len(moves))
    return None


def main():
    with open(os.path.join(DATA_DIR, "all_games.json")) as f:
        raw = json.load(f)

    wins = []
    for g in raw:
        if g.get("rules") != "chess":
            continue
        tc = g.get("time_class", "")
        if tc not in ("rapid", "blitz", "bullet"):
            continue
        w = g.get("white", {})
        b = g.get("black", {})
        if (w.get("username") or "").lower() == USERNAME:
            color, me, opp = "white", w, b
        elif (b.get("username") or "").lower() == USERNAME:
            color, me, opp = "black", b, w
        else:
            continue
        if me.get("result") != "win":
            continue
        pgn = g.get("pgn", "")
        if not pgn:
            continue
        moves = parse_san_moves(pgn)
        full_moves = (len(moves) + 1) // 2
        if full_moves < 10:
            continue

        end_time = g.get("end_time", 0)
        dt = datetime.fromtimestamp(end_time, tz=timezone.utc) if end_time else None
        year = dt.year if dt else 0
        date_str = dt.strftime("%Y-%m-%d") if dt else ""

        eco_m = re.search(r'\[ECO\s+"([^"]+)"\]', pgn)
        eco_url_m = re.search(r'\[ECOUrl\s+"([^"]+)"\]', pgn)
        eco = eco_m.group(1) if eco_m else ""
        opening = clean_opening(eco_url_m.group(1) if eco_url_m else g.get("eco", ""), eco)

        acc = g.get("accuracies", {})
        my_acc = acc.get(color) if isinstance(acc, dict) else None
        opp_acc = acc.get("black" if color == "white" else "white") if isinstance(acc, dict) else None

        wins.append({
            "url": g.get("url", ""),
            "tc": tc,
            "color": color,
            "my_rating": me.get("rating", 0),
            "opponent": opp.get("username", "Opponent"),
            "opp_rating": opp.get("rating", 0),
            "rating_diff": (opp.get("rating", 0) - me.get("rating", 0)),
            "my_acc": round(my_acc, 1) if my_acc is not None else None,
            "opp_acc": round(opp_acc, 1) if opp_acc is not None else None,
            "end_reason": opp.get("result", ""),
            "full_moves": full_moves,
            "moves": moves,
            "pgn": pgn,
            "eco": eco,
            "opening": opening,
            "year": year,
            "date": date_str,
            "end_time": end_time,
        })

    print(f"Scanned {len(wins)} qualifying wins (>=10 moves).", flush=True)

    selected = []
    used_urls = set()

    def add_game(g, cat, cat_label, badge, headline, story, key_ply=None):
        if g["url"] in used_urls:
            return False
        used_urls.add(g["url"])
        selected.append({
            "id": len(selected) + 1,
            "category": cat,
            "cat_label": cat_label,
            "badge": badge,
            "headline": headline,
            "story": story,
            "tc": g["tc"],
            "color": g["color"],
            "year": g["year"],
            "date": g["date"],
            "opening": g["opening"],
            "eco": g["eco"],
            "my_rating": g["my_rating"],
            "opponent": g["opponent"],
            "opp_rating": g["opp_rating"],
            "rating_diff": g["rating_diff"],
            "my_acc": g["my_acc"],
            "opp_acc": g["opp_acc"],
            "end_reason": g["end_reason"],
            "full_moves": g["full_moves"],
            "key_ply": key_ply or len(g["moves"]),
            "url": g["url"],
            "moves": g["moves"],
        })
        return True

    # 1. GIANT SLAYERS: Highest-rated opponents defeated (non-abandoned, >=16 moves)
    giants = [g for g in wins if g["end_reason"] in ("checkmated", "resigned") and g["full_moves"] >= 16]
    giants.sort(key=lambda x: (x["opp_rating"], x["rating_diff"]), reverse=True)
    cnt = 0
    for g in giants:
        if add_game(
            g, "giants", "🏆 Giant Slayers", f"Beat {g['opp_rating']}",
            f"Took Down a {g['opp_rating']}-Rated Opponent ({g['tc'].title()})",
            f"Playing {g['color'].title()} at {g['my_rating']} Elo, you defeated {g['opponent']} ({g['opp_rating']}) in {g['full_moves']} moves ({g['end_reason']})" + (f" with {g['my_acc']}% accuracy." if g["my_acc"] else "."),
        ):
            cnt += 1
        if cnt >= 5:
            break

    # 2. MASTERPIECES: Highest Chess.com accuracy wins (>= 22 moves, non-timeout)
    masters = [g for g in wins if g["my_acc"] is not None and g["full_moves"] >= 22 and g["end_reason"] in ("checkmated", "resigned")]
    masters.sort(key=lambda x: (x["my_acc"], x["opp_rating"]), reverse=True)
    cnt = 0
    for g in masters:
        if add_game(
            g, "masterpieces", "💎 Masterpieces", f"{g['my_acc']}% Accuracy",
            f"{g['my_acc']}% Accuracy Clinic in the {g['opening']}",
            f"Near-flawless {g['full_moves']}-move {g['tc']} win as {g['color'].title()} against {g['opponent']} ({g['opp_rating']}), finishing by {g['end_reason']}.",
        ):
            cnt += 1
        if cnt >= 5:
            break

    # 3. SACRIFICIAL ATTACKS: Down >=3 material in the final 16 plies before checkmate!
    mate_candidates = [g for g in wins if g["end_reason"] == "checkmated" and 14 <= g["full_moves"] <= 48 and g["opp_rating"] >= 1500]
    mate_candidates.sort(key=lambda x: x["opp_rating"], reverse=True)
    sac_hits = []
    for g in mate_candidates[:350]:
        if g["url"] in used_urls:
            continue
        res = check_sacrificial_mate(g["pgn"], g["color"])
        if res:
            deficit, sac_ply, final_ply = res
            sac_hits.append((deficit, g["opp_rating"], sac_ply, g))
    sac_hits.sort(key=lambda x: (x[0] >= 5, x[1], x[0]), reverse=True)
    cnt = 0
    for deficit, _, sac_ply, g in sac_hits:
        sac_word = "Queen/Heavy Sacrifice" if deficit >= 7 else ("Rook+ Sacrifice" if deficit >= 5 else "Piece Sacrifice")
        if add_game(
            g, "sacrifices", "🔥 Sacrificial Mates", f"-{deficit} pts → Mate!",
            f"{sac_word} Checkmate vs {g['opponent']} ({g['opp_rating']})",
            f"You went down {deficit} points of material around move {(sac_ply + 1)//2} in this {g['tc']} clash and hunted the king down for checkmate on move {g['full_moves']}!",
            key_ply=sac_ply,
        ):
            cnt += 1
        if cnt >= 5:
            break

    # 4. BRUTAL MINIATURES: Checkmates in 10-19 moves against strong opponents
    minis = [g for g in wins if g["end_reason"] == "checkmated" and 10 <= g["full_moves"] <= 19 and g["opp_rating"] >= 1500]
    minis.sort(key=lambda x: (x["opp_rating"], -x["full_moves"]), reverse=True)
    cnt = 0
    for g in minis:
        if add_game(
            g, "miniatures", "⚡ Miniatures", f"Mate in {g['full_moves']}",
            f"{g['full_moves']}-Move Knockout in the {g['opening']}",
            f"Fast, ruthless {g['tc']} attack as {g['color'].title()}—checkmating {g['opponent']} ({g['opp_rating']}) before move 20.",
        ):
            cnt += 1
        if cnt >= 5:
            break

    # 5. EPIC ENDGAME GRINDS: 55+ move wins ending in checkmate or resignation
    epics = [g for g in wins if g["full_moves"] >= 55 and g["end_reason"] in ("checkmated", "resigned") and g["opp_rating"] >= 1700]
    epics.sort(key=lambda x: (x["end_reason"] == "checkmated", x["opp_rating"], x["full_moves"]), reverse=True)
    cnt = 0
    for g in epics:
        if add_game(
            g, "endgames", "♟️ Endgame Grinds", f"{g['full_moves']} Moves",
            f"{g['full_moves']}-Move Marathon Win vs {g['opponent']} ({g['opp_rating']})",
            f"Classic Saumitra endgame grit—outlasting a {g['opp_rating']} opponent across {g['full_moves']} moves in {g['tc']} ({g['end_reason']}).",
        ):
            cnt += 1
        if cnt >= 4:
            break

    # 6. BEST GAME OF EACH YEAR (2020-2026)
    years = sorted({g["year"] for g in wins if 2020 <= g["year"] <= 2026})
    for yr in years:
        yg = [g for g in wins if g["year"] == yr and g["url"] not in used_urls and g["end_reason"] in ("checkmated", "resigned") and g["full_moves"] >= 18]
        # Prefer high accuracy or checkmate against highest-rated opponent that year
        yg.sort(key=lambda x: ((x["my_acc"] or 75) * 8 + x["opp_rating"] + (80 if x["end_reason"] == "checkmated" else 0)), reverse=True)
        if yg:
            g = yg[0]
            acc_txt = f" ({g['my_acc']}% acc)" if g["my_acc"] else ""
            add_game(
                g, "yearly", "📅 Through the Years", str(yr),
                f"{yr} Highlight: Beat {g['opponent']} ({g['opp_rating']}){acc_txt}",
                f"Your signature {yr} win at {g['my_rating']} Elo in {g['tc']}—{g['opening']} won in {g['full_moves']} moves ({g['end_reason']}).",
            )

    out_json = os.path.join(DATA_DIR, "highlights.json")
    with open(out_json, "w") as f:
        json.dump({"count": len(selected), "games": selected}, f, indent=2)

    print(f"Saved {len(selected)} Hall of Fame games to {out_json}", flush=True)
    for g in selected:
        print(f"  [{g['id']:2d}] {g['category']:12s} | {g['date']} | {g['tc']:6s} | {g['my_rating']} vs {g['opp_rating']} | {g['full_moves']}m | {g['headline']}", flush=True)

    # Re-bundle site/data.js including highlights!
    full = json.load(open(os.path.join(DATA_DIR, "full_analysis.json")))
    sf = json.load(open(os.path.join(DATA_DIR, "stockfish_analysis.json")))
    data_js = os.path.join(SITE_DIR, "data.js")
    with open(data_js, "w") as f:
        f.write("window.CHESS_DATA = ")
        json.dump({"full": full, "stockfish": sf, "highlights": {"count": len(selected), "games": selected}}, f, separators=(",", ":"))
        f.write(";\n")
    print(f"Re-bundled {data_js} ({os.path.getsize(data_js):,} bytes)", flush=True)


if __name__ == "__main__":
    main()
