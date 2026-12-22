#!/usr/bin/env python3
"""
Build site/activity.js — a day-of-week x hour-of-day activity/performance
heatmap from the raw Chess.com archive (data/all_games.json).

Nothing here needs Stockfish; it's pure game metadata (end_time + result).
Times are bucketed in the player's local timezone (default America/Denver,
Boulder) so "when do I play my best" is meaningful.

Run:  python3 scripts/build_activity.py [America/Denver]
"""
import json
import os
import sys
from collections import defaultdict
from datetime import datetime, timezone

try:
    from zoneinfo import ZoneInfo
except ImportError:  # py<3.9 fallback: UTC only
    ZoneInfo = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TZ_NAME = sys.argv[1] if len(sys.argv) > 1 else "America/Denver"
STD = {"rapid", "blitz", "bullet"}
LOSS = {"resigned", "timeout", "checkmated", "abandoned", "lose", "bughousepartnerlose", "kingofthehill", "threecheck"}
DRAW = {"agreed", "repetition", "stalemate", "insufficient", "timevsinsufficient", "50move"}


def score_of(result):
    if result == "win":
        return 1.0
    if result in DRAW:
        return 0.5
    return 0.0  # any loss reason


def main():
    games = json.load(open(os.path.join(ROOT, "data", "all_games.json")))
    prof = json.load(open(os.path.join(ROOT, "data", "profile.json")))
    uname = (prof.get("username") or "saumitraphatak").lower()
    tz = ZoneInfo(TZ_NAME) if ZoneInfo else timezone.utc

    # agg[fmt][weekday][hour] = [games, score_sum]
    def new_grid():
        return [[[0, 0.0] for _ in range(24)] for _ in range(7)]

    agg = {k: new_grid() for k in ["overall", "rapid", "blitz", "bullet"]}

    for g in games:
        tcl = g.get("time_class")
        if tcl not in STD:
            continue
        white = g.get("white", {}); black = g.get("black", {})
        me = white if str(white.get("username", "")).lower() == uname else black
        s = score_of(me.get("result", ""))
        et = g.get("end_time")
        if not et:
            continue
        dt = datetime.fromtimestamp(int(et), tz)
        wd, hr = dt.weekday(), dt.hour  # Monday=0
        for fmt in ("overall", tcl):
            cell = agg[fmt][wd][hr]
            cell[0] += 1
            cell[1] += s

    def finalize(grid):
        cells = [[None] * 24 for _ in range(7)]
        by_wd = [[0, 0.0] for _ in range(7)]
        by_hr = [[0, 0.0] for _ in range(24)]
        total_g = 0; total_s = 0.0
        for wd in range(7):
            for hr in range(24):
                g, s = grid[wd][hr]
                cells[wd][hr] = {"g": g, "r": round(100 * s / g, 1) if g else None}
                by_wd[wd][0] += g; by_wd[wd][1] += s
                by_hr[hr][0] += g; by_hr[hr][1] += s
                total_g += g; total_s += s
        return {
            "cells": cells,
            "by_weekday": [{"g": g, "r": round(100 * s / g, 1) if g else None} for g, s in by_wd],
            "by_hour": [{"g": g, "r": round(100 * s / g, 1) if g else None} for g, s in by_hr],
            "total_games": total_g,
            "overall_rate": round(100 * total_s / total_g, 1) if total_g else None,
        }

    out = {
        "tz": TZ_NAME,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "weekday_labels": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
        "formats": {k: finalize(v) for k, v in agg.items()},
    }

    dest = os.path.join(ROOT, "site", "activity.js")
    with open(dest, "w") as f:
        f.write("window.CHESS_ACTIVITY = " + json.dumps(out, separators=(",", ":")) + ";\n")
    tg = out["formats"]["overall"]["total_games"]
    print(f"Wrote {dest} ({os.path.getsize(dest)} bytes) — {tg} standard games bucketed in {TZ_NAME}.")


if __name__ == "__main__":
    main()
