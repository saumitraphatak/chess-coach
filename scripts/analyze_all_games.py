#!/usr/bin/env python3
"""
Comprehensive statistical & structural analysis across ALL Chess.com games
for saumitraphatak (Overall, Rapid, Blitz, Bullet).
Uses multiprocessing across CPU cores for fast PGN parsing.
"""
import json
import os
import re
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from multiprocessing import Pool, cpu_count

USERNAME = "saumitraphatak"
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")

WIN_RESULTS = {"win"}
DRAW_RESULTS = {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}
LOSS_RESULTS = {"checkmated", "timeout", "resigned", "lose", "abandoned"}

ECO_URL_RE = re.compile(r'/openings/([^"\s]+)')
CLK_RE = re.compile(r'\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]')
MOVE_TOKEN_RE = re.compile(r'\{[^}]*\}|\d+\.{1,3}|\s+')


def clean_opening_name(eco_url, eco_code):
    if eco_url:
        m = ECO_URL_RE.search(eco_url)
        if m:
            slug = m.group(1)
            # Strip trailing move numbers like -3.Nf3-Nc6 or -2...Nc6
            parts = slug.split("-")
            name_parts = []
            for p in parts:
                if re.match(r'^\d+\.', p) or re.match(r'^\d+\.\.\.', p):
                    break
                name_parts.append(p)
            name = " ".join(name_parts).strip()
            if name:
                return name
    return eco_code or "Unknown Opening"


def parse_pgn_headers_and_moves(pgn):
    if not pgn:
        return {}, [], []
    headers = {}
    lines = pgn.splitlines()
    move_lines = []
    for line in lines:
        if line.startswith("[") and line.endswith("]"):
            m = re.match(r'^\[(\w+)\s+"(.*)"\]$', line)
            if m:
                headers[m.group(1)] = m.group(2)
        elif line.strip():
            move_lines.append(line.strip())

    movetext = " ".join(move_lines)
    # Extract clock times (in seconds)
    clks = []
    for h, m, s in CLK_RE.findall(movetext):
        clks.append(int(h) * 3600 + int(m) * 60 + float(s))

    # Strip comments and move numbers to get SAN moves
    clean = re.sub(r'\{[^}]*\}', ' ', movetext)
    clean = re.sub(r'\([^)]*\)', ' ', clean)
    clean = re.sub(r'\d+\.{1,3}', ' ', clean)
    tokens = clean.split()
    moves = []
    for t in tokens:
        if t in ("1-0", "0-1", "1/2-1/2", "*"):
            break
        if t.startswith("$"):
            continue
        moves.append(t)
    return headers, moves, clks


def process_game(g):
    if g.get("rules") != "chess":
        return None
    tc = g.get("time_class", "other")
    if tc not in ("rapid", "blitz", "bullet", "daily"):
        return None

    white = g.get("white", {})
    black = g.get("black", {})
    w_user = (white.get("username") or "").lower()
    b_user = (black.get("username") or "").lower()

    if w_user == USERNAME:
        color = "white"
        me, opp = white, black
    elif b_user == USERNAME:
        color = "black"
        me, opp = black, white
    else:
        return None

    my_res_raw = me.get("result", "")
    opp_res_raw = opp.get("result", "")

    if my_res_raw in WIN_RESULTS:
        outcome = "win"
        reason = opp_res_raw  # how opponent lost (checkmated, resigned, timeout, abandoned)
    elif my_res_raw in DRAW_RESULTS:
        outcome = "draw"
        reason = my_res_raw
    else:
        outcome = "loss"
        reason = my_res_raw

    end_time = g.get("end_time", 0)
    my_rating = me.get("rating", 0)
    opp_rating = opp.get("rating", 0)
    acc = g.get("accuracies", {})
    my_acc = acc.get(color) if isinstance(acc, dict) else None

    pgn = g.get("pgn", "")
    headers, moves, clks = parse_pgn_headers_and_moves(pgn)

    eco_code = headers.get("ECO", "")
    eco_url = headers.get("ECOUrl", g.get("eco", ""))
    opening = clean_opening_name(eco_url, eco_code)

    # First 8 plies for move tree
    first_plies = moves[:8]
    total_plies = len(moves)
    full_moves = (total_plies + 1) // 2

    # Castling detection for player
    my_moves = moves[0::2] if color == "white" else moves[1::2]
    castled = "none"
    castled_move = None
    for idx, mv in enumerate(my_moves, 1):
        if mv.startswith("O-O-O"):
            castled = "queenside"
            castled_move = idx
            break
        elif mv.startswith("O-O"):
            castled = "kingside"
            castled_move = idx
            break

    # Early queen move detection (moves 1-6)
    early_queen = any(mv.startswith("Q") for mv in my_moves[:6])

    # Clock analysis: player's clocks
    my_clks = clks[0::2] if color == "white" else clks[1::2]
    final_clk = my_clks[-1] if my_clks else None
    low_time = (final_clk is not None and final_clk < 15.0)

    # Reached endgame proxy (full_moves >= 35 or queen traded before move 35)
    queen_captures = sum(1 for mv in moves if "x" in mv and "Q" in mv)
    long_game = full_moves >= 35

    return {
        "url": g.get("url", ""),
        "tc": tc,
        "time_control": g.get("time_control", ""),
        "color": color,
        "outcome": outcome,
        "reason": reason,
        "end_time": end_time,
        "my_rating": my_rating,
        "opp_rating": opp_rating,
        "opp_username": opp.get("username", ""),
        "my_acc": my_acc,
        "eco": eco_code,
        "opening": opening,
        "first_plies": first_plies,
        "full_moves": full_moves,
        "castled": castled,
        "castled_move": castled_move,
        "early_queen": early_queen,
        "final_clk": final_clk,
        "low_time": low_time,
        "long_game": long_game,
    }


def compute_format_summary(games):
    games = sorted(games, key=lambda x: x["end_time"])
    n = len(games)
    if n == 0:
        return {}

    wins = sum(1 for g in games if g["outcome"] == "win")
    losses = sum(1 for g in games if g["outcome"] == "loss")
    draws = sum(1 for g in games if g["outcome"] == "draw")

    # White vs Black
    color_stats = {}
    for c in ("white", "black"):
        cg = [g for g in games if g["color"] == c]
        cn = len(cg)
        cw = sum(1 for g in cg if g["outcome"] == "win")
        cl = sum(1 for g in cg if g["outcome"] == "loss")
        cd = sum(1 for g in cg if g["outcome"] == "draw")
        color_stats[c] = {
            "games": cn, "wins": cw, "losses": cl, "draws": cd,
            "win_rate": round(100 * cw / cn, 1) if cn else 0,
            "score_rate": round(100 * (cw + 0.5 * cd) / cn, 1) if cn else 0,
        }

    # Termination breakdown (for wins and for losses)
    win_reasons = Counter(g["reason"] for g in games if g["outcome"] == "win")
    loss_reasons = Counter(g["reason"] for g in games if g["outcome"] == "loss")
    draw_reasons = Counter(g["reason"] for g in games if g["outcome"] == "draw")

    # Rating history (monthly aggregation: avg, max, min, end rating, game count)
    monthly = defaultdict(list)
    for g in games:
        if g["end_time"] and g["my_rating"]:
            dt = datetime.fromtimestamp(g["end_time"], tz=timezone.utc)
            ym = dt.strftime("%Y-%m")
            monthly[ym].append(g)

    rating_history = []
    for ym in sorted(monthly.keys()):
        mg = monthly[ym]
        ratings = [x["my_rating"] for x in mg]
        mw = sum(1 for x in mg if x["outcome"] == "win")
        rating_history.append({
            "month": ym,
            "games": len(mg),
            "end_rating": ratings[-1],
            "max_rating": max(ratings),
            "avg_rating": round(sum(ratings) / len(ratings)),
            "win_rate": round(100 * mw / len(mg), 1),
        })

    all_ratings = [g["my_rating"] for g in games if g["my_rating"]]
    peak_rating = max(all_ratings) if all_ratings else 0
    current_rating = all_ratings[-1] if all_ratings else 0
    first_rating = all_ratings[0] if all_ratings else 0

    # Recent 100 games
    recent = games[-100:]
    rw = sum(1 for g in recent if g["outcome"] == "win")
    rl = sum(1 for g in recent if g["outcome"] == "loss")
    rd = sum(1 for g in recent if g["outcome"] == "draw")

    # Accuracy stats (where Chess.com provides them)
    accs = [g["my_acc"] for g in games if g["my_acc"] is not None]
    acc_wins = [g["my_acc"] for g in games if g["my_acc"] is not None and g["outcome"] == "win"]
    acc_losses = [g["my_acc"] for g in games if g["my_acc"] is not None and g["outcome"] == "loss"]

    # Openings by color
    openings_by_color = {}
    for c in ("white", "black"):
        op_map = defaultdict(lambda: {"games": 0, "wins": 0, "losses": 0, "draws": 0, "eco": "", "avg_moves": 0, "timeouts": 0})
        for g in games:
            if g["color"] != c:
                continue
            op = g["opening"]
            d = op_map[op]
            d["games"] += 1
            d["eco"] = d["eco"] or g["eco"]
            d["avg_moves"] += g["full_moves"]
            if g["outcome"] == "win":
                d["wins"] += 1
            elif g["outcome"] == "loss":
                d["losses"] += 1
                if g["reason"] == "timeout":
                    d["timeouts"] += 1
            else:
                d["draws"] += 1

        op_list = []
        for name, d in op_map.items():
            gn = d["games"]
            op_list.append({
                "name": name,
                "eco": d["eco"],
                "games": gn,
                "wins": d["wins"],
                "losses": d["losses"],
                "draws": d["draws"],
                "win_rate": round(100 * d["wins"] / gn, 1),
                "score_rate": round(100 * (d["wins"] + 0.5 * d["draws"]) / gn, 1),
                "avg_moves": round(d["avg_moves"] / gn, 1),
                "timeout_loss_pct": round(100 * d["timeouts"] / max(d["losses"], 1), 1),
            })

        op_list.sort(key=lambda x: x["games"], reverse=True)
        min_thresh = 20 if n >= 1000 else 8
        qualified = [x for x in op_list if x["games"] >= min_thresh]
        openings_by_color[c] = {
            "most_played": op_list[:15],
            "best": sorted(qualified, key=lambda x: x["score_rate"], reverse=True)[:8],
            "worst": sorted(qualified, key=lambda x: x["score_rate"])[:8],
        }

    # Usual moves (first move as White, responses to 1.e4 and 1.d4 as Black, and top 4-ply lines)
    white_first = defaultdict(lambda: {"games": 0, "wins": 0, "draws": 0, "losses": 0})
    black_vs_e4 = defaultdict(lambda: {"games": 0, "wins": 0, "draws": 0, "losses": 0})
    black_vs_d4 = defaultdict(lambda: {"games": 0, "wins": 0, "draws": 0, "losses": 0})
    white_lines = defaultdict(lambda: {"games": 0, "wins": 0, "draws": 0, "losses": 0})
    black_lines = defaultdict(lambda: {"games": 0, "wins": 0, "draws": 0, "losses": 0})

    for g in games:
        plies = g["first_plies"]
        if not plies:
            continue
        o = g["outcome"]
        if g["color"] == "white":
            m1 = plies[0]
            white_first[m1]["games"] += 1
            white_first[m1][o + "s" if o != "loss" else "losses"] += 1
            if len(plies) >= 4:
                line = f"1. {plies[0]} {plies[1]} 2. {plies[2]} {plies[3]}"
                white_lines[line]["games"] += 1
                white_lines[line][o + "s" if o != "loss" else "losses"] += 1
        else:
            if len(plies) >= 2:
                if plies[0] == "e4":
                    m1 = plies[1]
                    black_vs_e4[m1]["games"] += 1
                    black_vs_e4[m1][o + "s" if o != "loss" else "losses"] += 1
                elif plies[0] == "d4":
                    m1 = plies[1]
                    black_vs_d4[m1]["games"] += 1
                    black_vs_d4[m1][o + "s" if o != "loss" else "losses"] += 1
            if len(plies) >= 4:
                line = f"1. {plies[0]} {plies[1]} 2. {plies[2]} {plies[3]}"
                black_lines[line]["games"] += 1
                black_lines[line][o + "s" if o != "loss" else "losses"] += 1

    def fmt_move_map(mp, limit=10):
        res = []
        for k, v in mp.items():
            gn = v["games"]
            res.append({
                "move": k,
                "games": gn,
                "wins": v["wins"],
                "draws": v["draws"],
                "losses": v["losses"],
                "win_rate": round(100 * v["wins"] / gn, 1),
                "score_rate": round(100 * (v["wins"] + 0.5 * v["draws"]) / gn, 1),
            })
        res.sort(key=lambda x: x["games"], reverse=True)
        return res[:limit]

    # Castling habits
    castling = {}
    for ctype in ("kingside", "queenside", "none"):
        sub = [g for g in games if g["castled"] == ctype]
        sn = len(sub)
        sw = sum(1 for g in sub if g["outcome"] == "win")
        sd = sum(1 for g in sub if g["outcome"] == "draw")
        castling[ctype] = {
            "games": sn,
            "pct": round(100 * sn / n, 1),
            "win_rate": round(100 * sw / sn, 1) if sn else 0,
            "score_rate": round(100 * (sw + 0.5 * sd) / sn, 1) if sn else 0,
        }

    # Early queen sorties
    eq_yes = [g for g in games if g["early_queen"]]
    eq_no = [g for g in games if not g["early_queen"]]
    early_queen_stats = {
        "yes_games": len(eq_yes),
        "yes_pct": round(100 * len(eq_yes) / n, 1),
        "yes_win_rate": round(100 * sum(1 for g in eq_yes if g["outcome"] == "win") / max(len(eq_yes), 1), 1),
        "no_win_rate": round(100 * sum(1 for g in eq_no if g["outcome"] == "win") / max(len(eq_no), 1), 1),
    }

    # Game length stats (short <20, medium 20-35, long 35+)
    length_buckets = {}
    for label, lo, hi in [("Short (<20 moves)", 0, 19), ("Medium (20-35 moves)", 20, 35), ("Long / Endgame (36+ moves)", 36, 999)]:
        sub = [g for g in games if lo <= g["full_moves"] <= hi]
        sn = len(sub)
        sw = sum(1 for g in sub if g["outcome"] == "win")
        sd = sum(1 for g in sub if g["outcome"] == "draw")
        length_buckets[label] = {
            "games": sn,
            "pct": round(100 * sn / n, 1),
            "win_rate": round(100 * sw / sn, 1) if sn else 0,
            "score_rate": round(100 * (sw + 0.5 * sd) / sn, 1) if sn else 0,
        }

    # Tilt / Streak analysis (performance right after previous game within 30 mins)
    streak_buckets = defaultdict(lambda: {"games": 0, "wins": 0, "losses": 0, "draws": 0})
    cur_loss_streak = 0
    cur_win_streak = 0
    prev_time = 0
    for g in games:
        within_session = (g["end_time"] - prev_time) <= 1800 if prev_time else False
        if not within_session:
            cur_loss_streak = 0
            cur_win_streak = 0
            bucket = "Fresh session"
        elif cur_win_streak >= 2:
            bucket = "After 2+ wins"
        elif cur_win_streak == 1:
            bucket = "After 1 win"
        elif cur_loss_streak == 1:
            bucket = "After 1 loss"
        elif cur_loss_streak == 2:
            bucket = "After 2 losses"
        else:
            bucket = "After 3+ losses (tilt)"

        streak_buckets[bucket]["games"] += 1
        streak_buckets[bucket][g["outcome"] + "s" if g["outcome"] != "loss" else "losses"] += 1

        if g["outcome"] == "win":
            cur_win_streak += 1
            cur_loss_streak = 0
        elif g["outcome"] == "loss":
            cur_loss_streak += 1
            cur_win_streak = 0
        else:
            cur_win_streak = 0
            cur_loss_streak = 0
        prev_time = g["end_time"]

    tilt_stats = []
    for label in ["Fresh session", "After 2+ wins", "After 1 win", "After 1 loss", "After 2 losses", "After 3+ losses (tilt)"]:
        d = streak_buckets[label]
        gn = d["games"]
        tilt_stats.append({
            "state": label,
            "games": gn,
            "win_rate": round(100 * d["wins"] / gn, 1) if gn else 0,
            "score_rate": round(100 * (d["wins"] + 0.5 * d["draws"]) / gn, 1) if gn else 0,
        })

    # Time of day (US Eastern approx UTC-5 for Lafayette, IN)
    tod_buckets = defaultdict(lambda: {"games": 0, "wins": 0, "draws": 0})
    for g in games:
        if not g["end_time"]:
            continue
        hr = (datetime.fromtimestamp(g["end_time"], tz=timezone.utc).hour - 5) % 24
        if 6 <= hr < 12:
            b = "Morning (6am-12pm)"
        elif 12 <= hr < 18:
            b = "Afternoon (12pm-6pm)"
        elif 18 <= hr < 23:
            b = "Evening (6pm-11pm)"
        else:
            b = "Late Night (11pm-6am)"
        tod_buckets[b]["games"] += 1
        if g["outcome"] == "win":
            tod_buckets[b]["wins"] += 1
        elif g["outcome"] == "draw":
            tod_buckets[b]["draws"] += 1

    tod_stats = []
    for b in ["Morning (6am-12pm)", "Afternoon (12pm-6pm)", "Evening (6pm-11pm)", "Late Night (11pm-6am)"]:
        d = tod_buckets[b]
        gn = d["games"]
        tod_stats.append({
            "window": b,
            "games": gn,
            "win_rate": round(100 * d["wins"] / gn, 1) if gn else 0,
            "score_rate": round(100 * (d["wins"] + 0.5 * d["draws"]) / gn, 1) if gn else 0,
        })

    # Rating differential buckets
    diff_stats = []
    for label, lo, hi in [
        ("Much Lower (<-100)", -9999, -101),
        ("Slightly Lower (-100 to -26)", -100, -26),
        ("Even (-25 to +25)", -25, 25),
        ("Slightly Higher (+26 to +100)", 26, 100),
        ("Much Higher (>+100)", 101, 9999),
    ]:
        sub = [g for g in games if g["my_rating"] and g["opp_rating"] and lo <= (g["opp_rating"] - g["my_rating"]) <= hi]
        sn = len(sub)
        sw = sum(1 for g in sub if g["outcome"] == "win")
        sd = sum(1 for g in sub if g["outcome"] == "draw")
        diff_stats.append({
            "bucket": label,
            "games": sn,
            "win_rate": round(100 * sw / sn, 1) if sn else 0,
            "score_rate": round(100 * (sw + 0.5 * sd) / sn, 1) if sn else 0,
        })

    # Time trouble stats
    with_clk = [g for g in games if g["final_clk"] is not None]
    low_time_games = [g for g in with_clk if g["low_time"]]
    low_time_losses = sum(1 for g in low_time_games if g["outcome"] == "loss")
    avg_moves_all = round(sum(g["full_moves"] for g in games) / n, 1)
    avg_moves_win = round(sum(g["full_moves"] for g in games if g["outcome"] == "win") / max(wins, 1), 1)
    avg_moves_loss = round(sum(g["full_moves"] for g in games if g["outcome"] == "loss") / max(losses, 1), 1)

    return {
        "games": n,
        "wins": wins,
        "losses": losses,
        "draws": draws,
        "win_rate": round(100 * wins / n, 1),
        "loss_rate": round(100 * losses / n, 1),
        "draw_rate": round(100 * draws / n, 1),
        "score_rate": round(100 * (wins + 0.5 * draws) / n, 1),
        "current_rating": current_rating,
        "peak_rating": peak_rating,
        "first_rating": first_rating,
        "recent_100": {
            "games": len(recent),
            "wins": rw,
            "losses": rl,
            "draws": rd,
            "win_rate": round(100 * rw / max(len(recent), 1), 1),
        },
        "accuracy": {
            "count": len(accs),
            "avg": round(sum(accs) / len(accs), 1) if accs else None,
            "avg_win": round(sum(acc_wins) / len(acc_wins), 1) if acc_wins else None,
            "avg_loss": round(sum(acc_losses) / len(acc_losses), 1) if acc_losses else None,
        },
        "color_stats": color_stats,
        "win_reasons": dict(win_reasons.most_common()),
        "loss_reasons": dict(loss_reasons.most_common()),
        "draw_reasons": dict(draw_reasons.most_common()),
        "rating_history": rating_history,
        "openings": openings_by_color,
        "usual_moves": {
            "white_first": fmt_move_map(white_first, 8),
            "black_vs_e4": fmt_move_map(black_vs_e4, 8),
            "black_vs_d4": fmt_move_map(black_vs_d4, 8),
            "white_lines": fmt_move_map(white_lines, 12),
            "black_lines": fmt_move_map(black_lines, 12),
        },
        "castling": castling,
        "early_queen": early_queen_stats,
        "length_buckets": length_buckets,
        "avg_moves": {"all": avg_moves_all, "win": avg_moves_win, "loss": avg_moves_loss},
        "tilt": tilt_stats,
        "time_of_day": tod_stats,
        "opponent_diff": diff_stats,
        "time_trouble": {
            "games_with_clock": len(with_clk),
            "low_time_games": len(low_time_games),
            "low_time_pct": round(100 * len(low_time_games) / max(len(with_clk), 1), 1),
            "low_time_loss_rate": round(100 * low_time_losses / max(len(low_time_games), 1), 1),
            "timeout_loss_pct": round(100 * loss_reasons.get("timeout", 0) / max(losses, 1), 1),
            "timeout_win_pct": round(100 * win_reasons.get("timeout", 0) / max(wins, 1), 1),
        },
    }


def main():
    t0 = time.time()
    with open(os.path.join(DATA_DIR, "all_games.json")) as f:
        raw_games = json.load(f)
    with open(os.path.join(DATA_DIR, "profile.json")) as f:
        profile = json.load(f)
    with open(os.path.join(DATA_DIR, "stats.json")) as f:
        api_stats = json.load(f)

    print(f"Loaded {len(raw_games)} raw games. Processing...", flush=True)
    parsed = [g for g in (process_game(r) for r in raw_games) if g is not None]

    print(f"Parsed {len(parsed)} standard chess games in {time.time() - t0:.1f}s.", flush=True)

    by_format = {
        "overall": [g for g in parsed if g["tc"] in ("rapid", "blitz", "bullet")],
        "rapid": [g for g in parsed if g["tc"] == "rapid"],
        "blitz": [g for g in parsed if g["tc"] == "blitz"],
        "bullet": [g for g in parsed if g["tc"] == "bullet"],
    }

    analysis = {
        "username": USERNAME,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "profile": {
            "username": profile.get("username", USERNAME),
            "name": profile.get("name", ""),
            "avatar": profile.get("avatar", ""),
            "country": profile.get("country", ""),
            "joined": profile.get("joined", 0),
            "url": profile.get("url", f"https://www.chess.com/member/{USERNAME}"),
        },
        "total_raw_games": len(raw_games),
        "total_standard_3formats": len(by_format["overall"]),
        "formats": {},
    }

    for fmt, glist in by_format.items():
        print(f"Computing summary for {fmt} ({len(glist)} games)...", flush=True)
        analysis["formats"][fmt] = compute_format_summary(glist)

    out_path = os.path.join(DATA_DIR, "full_analysis.json")
    with open(out_path, "w") as f:
        json.dump(analysis, f, indent=2)

    print(f"\nSaved full analysis to {out_path} in {time.time() - t0:.1f}s.", flush=True)
    for fmt in ("rapid", "blitz", "bullet"):
        s = analysis["formats"][fmt]
        print(f"  {fmt.upper():6s}: {s['games']:4d} games | Rating: {s['current_rating']} (Peak {s['peak_rating']}) | W/D/L: {s['win_rate']}%/{s['draw_rate']}%/{s['loss_rate']}% | Acc: {s['accuracy']['avg']} | Timeout losses: {s['time_trouble']['timeout_loss_pct']}%", flush=True)


if __name__ == "__main__":
    main()
