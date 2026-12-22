#!/usr/bin/env python3
"""
Setup dependencies (python-chess, Stockfish) and fetch all Chess.com games
for username 'saumitraphatak'.
"""
import json
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
import urllib.error

USERNAME = "saumitraphatak"
HEADERS = {
    "User-Agent": "PersonalChessCoach/1.0 (username: saumitraphatak)"
}

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
BIN_DIR = os.path.join(BASE_DIR, "bin")
os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(BIN_DIR, exist_ok=True)


def http_get_json(url, retries=3):
    for attempt in range(retries):
        req = urllib.request.Request(url, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                wait = 2 * (attempt + 1)
                print(f"  Rate limited on {url}, waiting {wait}s...", flush=True)
                time.sleep(wait)
            elif e.code == 404:
                return None
            else:
                if attempt == retries - 1:
                    raise
                time.sleep(1)
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(1)
    return None


def download_stockfish():
    sf_path = os.path.join(BIN_DIR, "stockfish")
    if os.path.exists(sf_path) and os.access(sf_path, os.X_OK):
        print(f"Stockfish already installed at {sf_path}", flush=True)
        return sf_path

    arch = platform.machine().lower()
    print(f"Downloading Stockfish for macOS ({arch})...", flush=True)
    rel = http_get_json("https://api.github.com/repos/official-stockfish/Stockfish/releases/latest")
    if not rel or "assets" not in rel:
        print("Warning: Could not fetch Stockfish release metadata.", flush=True)
        return None

    target_asset = None
    for asset in rel["assets"]:
        name = asset["name"].lower()
        if "macos" in name and name.endswith(".tar"):
            if arch in ("arm64", "aarch64") and ("apple-silicon" in name or "m1" in name):
                target_asset = asset
                break
            elif arch in ("x86_64", "amd64") and ("x86-64" in name or "intel" in name):
                target_asset = asset
                break

    if not target_asset:
        # fallback: any macos tar
        for asset in rel["assets"]:
            name = asset["name"].lower()
            if "macos" in name and name.endswith(".tar"):
                target_asset = asset
                break

    if not target_asset:
        print("Warning: No matching macOS Stockfish binary found in latest release.", flush=True)
        return None

    tar_path = os.path.join(BIN_DIR, target_asset["name"])
    print(f"  Fetching {target_asset['name']}...", flush=True)
    req = urllib.request.Request(target_asset["browser_download_url"], headers=HEADERS)
    with urllib.request.urlopen(req, timeout=120) as resp, open(tar_path, "wb") as out:
        shutil.copyfileobj(resp, out)

    extract_dir = os.path.join(BIN_DIR, "sf_extract")
    os.makedirs(extract_dir, exist_ok=True)
    with tarfile.open(tar_path, "r:*") as tf:
        tf.extractall(extract_dir)

    # Find the stockfish executable inside extract_dir
    found_bin = None
    for root, _, files in os.walk(extract_dir):
        for f in files:
            if "stockfish" in f.lower() and not f.endswith((".txt", ".md", ".tar")):
                candidate = os.path.join(root, f)
                if os.path.isfile(candidate) and os.path.getsize(candidate) > 1_000_000:
                    found_bin = candidate
                    break
        if found_bin:
            break

    if found_bin:
        shutil.copy2(found_bin, sf_path)
        os.chmod(sf_path, 0o755)
        os.remove(tar_path)
        shutil.rmtree(extract_dir, ignore_errors=True)
        print(f"Stockfish installed at {sf_path}", flush=True)
        return sf_path

    print("Warning: Could not locate Stockfish binary inside archive.", flush=True)
    return None


def fetch_chesscom_data():
    print(f"Fetching Chess.com profile & stats for {USERNAME}...", flush=True)
    profile = http_get_json(f"https://api.chess.com/pub/player/{USERNAME}")
    stats = http_get_json(f"https://api.chess.com/pub/player/{USERNAME}/stats")
    archives_resp = http_get_json(f"https://api.chess.com/pub/player/{USERNAME}/games/archives")

    if not archives_resp or "archives" not in archives_resp:
        raise RuntimeError(f"Could not fetch archives for {USERNAME}")

    with open(os.path.join(DATA_DIR, "profile.json"), "w") as f:
        json.dump(profile or {}, f, indent=2)
    with open(os.path.join(DATA_DIR, "stats.json"), "w") as f:
        json.dump(stats or {}, f, indent=2)

    archives = archives_resp["archives"]
    print(f"Found {len(archives)} monthly archives.", flush=True)

    all_games = []
    for idx, url in enumerate(archives, 1):
        ym = "/".join(url.rstrip("/").split("/")[-2:])
        data = http_get_json(url)
        games = data.get("games", []) if data else []
        all_games.extend(games)
        if idx % 10 == 0 or idx == len(archives):
            print(f"  [{idx}/{len(archives)}] Fetched {ym} -> total games so far: {len(all_games)}", flush=True)
        time.sleep(0.08)

    out_path = os.path.join(DATA_DIR, "all_games.json")
    with open(out_path, "w") as f:
        json.dump(all_games, f)

    # Quick breakdown by time_class and rules
    by_tc = {}
    by_rules = {}
    for g in all_games:
        tc = g.get("time_class", "unknown")
        rl = g.get("rules", "unknown")
        by_tc[tc] = by_tc.get(tc, 0) + 1
        by_rules[rl] = by_rules.get(rl, 0) + 1

    print(f"\nSaved {len(all_games)} total games to {out_path}", flush=True)
    print("By time_class:", json.dumps(by_tc), flush=True)
    print("By rules:", json.dumps(by_rules), flush=True)


if __name__ == "__main__":
    download_stockfish()
    fetch_chesscom_data()
