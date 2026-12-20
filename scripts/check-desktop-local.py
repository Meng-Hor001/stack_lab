"""Exercise the existing debug Tauri shell on the user's Linux desktop, offline."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "frontend/dist"
APP = ROOT / "target/debug/stacklab"
ORIGIN = "http://127.0.0.1:1420"
TYPES = {".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
         ".png": "image/png", ".woff2": "font/woff2"}


def assets(token):
    files = {}
    for path in DIST.rglob("*"):
        if path.suffix in TYPES and path.is_file() and path.resolve().is_relative_to(DIST):
            files["/" + path.relative_to(DIST).as_posix()] = TYPES[path.suffix], path.read_bytes()
    script = Path(__file__).with_name("check-desktop-local.js").read_text()
    files["/check.js"] = "text/javascript", script.replace("RESULT_TOKEN", token).encode()
    html = (DIST / "index.html").read_text()
    if '<script type="module"' not in html:
        raise SystemExit("Build the frontend first.")
    # Set simulated mode before the first application module reads engine preferences.
    files["/"] = "text/html", html.replace("<head>", '<head><script src="/check.js"></script>', 1).encode()
    return files


def main():
    if not APP.is_file() or not (DIST / "index.html").is_file():
        raise SystemExit("Run pnpm build:web && cargo build --locked --offline --workspace first.")
    token = secrets.token_hex(16)
    files = assets(token)
    complete = threading.Event()
    result = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.headers.get("Host") != "127.0.0.1:1420" or self.path not in files:
                return self.send_error(404)
            mime, data = files[self.path]
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            if self.path != "/" + token or self.headers.get("Origin") != ORIGIN:
                return self.send_error(403)
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 1024:
                return self.send_error(400)
            result.update(json.loads(self.rfile.read(length)))
            self.send_response(204)
            self.end_headers()
            complete.set()

    with tempfile.TemporaryDirectory() as home, ThreadingHTTPServer(("127.0.0.1", 1420), Handler) as server:
        profile = dict(os.environ, HOME=home, XDG_CONFIG_HOME=home+"/config",
                       XDG_CACHE_HOME=home+"/cache", XDG_DATA_HOME=home+"/data",
                       XDG_STATE_HOME=home+"/state")
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print("Opening the isolated simulated workspace. Leave the window untouched during the test.", flush=True)
        with subprocess.Popen([APP], env=profile, cwd=ROOT) as app:
            try:
                deadline = time.monotonic() + 90
                while not complete.wait(0.2):
                    if app.poll() is not None or time.monotonic() >= deadline:
                        raise SystemExit("No desktop result. Check display access and the debug build.")
            finally:
                app.terminate()
                try:
                    app.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    app.kill()
                server.shutdown()
    if result.get("passed") is not True:
        raise SystemExit("Dialog check failed at " + str(result.get("step", "startup")))
    print("PASS: simulated Tauri API checks, collection execution, container dialogs, focus, cancellation, conflicts, refresh and recreation.")


if __name__ == "__main__":
    try:
        main()
    except PermissionError as error:
        raise SystemExit(f"Desktop test access denied ({error}). Run from your desktop terminal.") from None
    except OSError as error:
        raise SystemExit(f"Could not start desktop test ({error}). Check that port 1420 is free.") from None
