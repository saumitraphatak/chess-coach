#!/usr/bin/env python3
"""
Chess Coach local server.

Serves the static site/ AND exposes a tiny local analysis API backed by the
Stockfish 19 binary shipped in bin/.  Everything stays on 127.0.0.1 — nothing
leaves the machine.  If the engine binary is missing or unusable the static
site still works; the front-end simply hides the live-analysis panel.

Endpoints:
  GET /engine/health
      -> {"ok": true, "name": "Stockfish 19 ...", "default_depth": 16}
  GET /engine/analyze?fen=<FEN>&depth=<1..24>&movetime=<ms>
      -> {"ok": true, "bestmove": "e2e4", "ponder": "...",
          "pv": ["e2e4","e7e5",...], "score": {"type":"cp|mate","value":N},
          "depth": N}

Pure standard library (no pip installs needed).
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE_DIR = os.path.join(ROOT, "site")
ENGINE_PATH = os.environ.get("CHESS_COACH_ENGINE", os.path.join(ROOT, "bin", "stockfish"))

FEN_RE = re.compile(r"^[1-8pnbrqkPNBRQK/]+ [wb] (-|[KQkq]{1,4}) (-|[a-h][36]) \d+ \d+$")
_engine_lock = threading.Lock()  # serialise engine access (one spawn at a time)


def _run_engine(commands, read_timeout=10.0):
    """Spawn the engine, feed UCI commands, return captured stdout lines."""
    proc = subprocess.Popen(
        [ENGINE_PATH],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, bufsize=1,
    )
    out_lines = []
    done = threading.Event()

    def reader():
        for line in proc.stdout:
            out_lines.append(line.rstrip("\n"))
            if line.startswith("bestmove") or line.strip() == "uciok":
                # don't stop on uciok during analyze; handled by caller via sentinel
                if line.startswith("bestmove"):
                    done.set()
                    break
        done.set()

    t = threading.Thread(target=reader, daemon=True)
    t.start()
    try:
        for c in commands:
            proc.stdin.write(c + "\n")
            proc.stdin.flush()
        done.wait(timeout=read_timeout)
    finally:
        try:
            proc.stdin.write("quit\n"); proc.stdin.flush()
        except Exception:
            pass
        try:
            proc.terminate()
        except Exception:
            pass
    return out_lines


def engine_name():
    lines = _run_engine(["uci"], read_timeout=5.0)
    for ln in lines:
        if ln.startswith("id name"):
            return ln[len("id name "):].strip()
    return None


def analyze(fen, depth=16, movetime=None):
    cmds = ["uci", "isready", "ucinewgame", f"position fen {fen}"]
    if movetime:
        cmds.append(f"go movetime {int(movetime)}")
        timeout = int(movetime) / 1000.0 + 5.0
    else:
        cmds.append(f"go depth {int(depth)}")
        timeout = 2.0 + depth * 1.2
    lines = _run_engine(cmds, read_timeout=timeout)

    best = None
    ponder = None
    last_info = {"pv": [], "score": None, "depth": None}
    for ln in lines:
        if ln.startswith("bestmove"):
            parts = ln.split()
            best = parts[1] if len(parts) > 1 else None
            if "ponder" in parts:
                ponder = parts[parts.index("ponder") + 1]
        elif ln.startswith("info") and " pv " in ln:
            toks = ln.split()
            try:
                if "depth" in toks:
                    last_info["depth"] = int(toks[toks.index("depth") + 1])
                if "score" in toks:
                    si = toks.index("score")
                    stype = toks[si + 1]
                    sval = int(toks[si + 2])
                    last_info["score"] = {"type": stype, "value": sval}
                pi = toks.index("pv")
                last_info["pv"] = toks[pi + 1:]
            except (ValueError, IndexError):
                pass
    return {
        "ok": best is not None,
        "bestmove": best,
        "ponder": ponder,
        "pv": last_info["pv"],
        "score": last_info["score"],
        "depth": last_info["depth"],
    }


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=SITE_DIR, **kw)

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/engine/health":
            if not (os.path.isfile(ENGINE_PATH) and os.access(ENGINE_PATH, os.X_OK)):
                return self._json({"ok": False, "reason": "engine binary not found or not executable", "path": ENGINE_PATH}, 200)
            with _engine_lock:
                name = None
                try:
                    name = engine_name()
                except Exception as e:
                    return self._json({"ok": False, "reason": str(e)}, 200)
            return self._json({"ok": bool(name), "name": name or "Unknown engine", "default_depth": 16})

        if parsed.path == "/engine/analyze":
            q = parse_qs(parsed.query)
            fen = (q.get("fen", [""])[0] or "").strip()
            if not FEN_RE.match(fen):
                return self._json({"ok": False, "reason": "invalid or missing FEN"}, 400)
            depth = max(1, min(24, int(q.get("depth", ["16"])[0] or 16)))
            movetime = q.get("movetime", [None])[0]
            movetime = int(movetime) if movetime else None
            if movetime:
                movetime = max(50, min(8000, movetime))
            with _engine_lock:
                try:
                    result = analyze(fen, depth=depth, movetime=movetime)
                except Exception as e:
                    return self._json({"ok": False, "reason": str(e)}, 200)
            return self._json(result)

        return super().do_GET()

    def end_headers(self):
        # allow the file:// app to call the API too
        if self.path.startswith("/engine/"):
            pass
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    engine_ok = os.path.isfile(ENGINE_PATH) and os.access(ENGINE_PATH, os.X_OK)
    print(f"Chess Coach running at http://localhost:{port}")
    print(f"  Static site : {SITE_DIR}")
    print(f"  Live engine : {'ENABLED (' + ENGINE_PATH + ')' if engine_ok else 'disabled (binary not found) — static app still works'}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        httpd.shutdown()


if __name__ == "__main__":
    main()
