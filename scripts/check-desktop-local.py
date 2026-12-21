"""Exercise the debug Tauri shell. Only --image-tools needs a public registry."""
import json
from contextlib import nullcontext
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import secrets
import subprocess
import tempfile
import threading
import time
import sys

ROOT = Path(__file__).resolve().parents[1]
DIST = (ROOT / "frontend/dist").resolve()
APP = Path(os.environ.get("STACKLAB_TEST_APP", ROOT / "target/debug/stacklab"))
PORT = int(os.environ.get("STACKLAB_TEST_PORT", "1420"))
ORIGIN = f"http://127.0.0.1:{PORT}"
TYPES = {".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
         ".png": "image/png", ".woff2": "font/woff2"}


def assets(token, fixture, compose, phase, preview):
    files = {}
    for path in DIST.rglob("*"):
        if path.suffix in TYPES and path.is_file() and path.resolve().is_relative_to(DIST):
            files["/" + path.relative_to(DIST).as_posix()] = TYPES[path.suffix], path.read_bytes()
    script = Path(__file__).with_name("check-image-tools.js" if phase == "images" else "check-library-desktop.js" if phase else "check-compose-desktop.js" if compose else "check-volume-desktop.js" if fixture else "check-desktop-local.js").read_text().replace("FIXTURE_NAME", fixture)
    if preview:
        script = "window.previewResponse = true;\n" + script
    files["/check.js"] = "text/javascript", script.replace("LIBRARY_PHASE", phase).replace("RESULT_TOKEN", token).encode()
    html = (DIST / "index.html").read_text()
    if '<script type="module"' not in html:
        raise SystemExit("Build the frontend first.")
    # Set simulated mode before the first application module reads engine preferences.
    files["/"] = "text/html", html.replace("<head>", '<head><script src="/check.js"></script>', 1).encode()
    return files


def main(fixture="", compose=False, library_home=None, phase="", preview=False):
    if not APP.is_file() or not (DIST / "index.html").is_file():
        raise SystemExit("Run pnpm build:web && cargo build --locked --offline --workspace first.")
    token = secrets.token_hex(16)
    files = assets(token, fixture, compose, phase, preview)
    complete = threading.Event()
    result = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.headers.get("Host") != f"127.0.0.1:{PORT}" or self.path not in files:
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
            data = json.loads(self.rfile.read(length))
            self.send_response(204)
            self.end_headers()
            if "progress" in data:
                print("Checking", data["progress"], flush=True)
                return
            result.update(data)
            complete.set()

    with (nullcontext(library_home) if library_home else tempfile.TemporaryDirectory(ignore_cleanup_errors=True)) as home, ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as server:
        profile = dict(os.environ, HOME=os.environ["HOME"] if fixture else home, XDG_CONFIG_HOME=home+"/config",
                       XDG_CACHE_HOME=home+"/cache", XDG_DATA_HOME=home+"/data",
                       XDG_STATE_HOME=home+"/state")
        if phase == "images":
            profile["HOME"] = os.environ["HOME"]
            if os.environ.get("STACKLAB_TEST_TRIVY_CACHE"):
                Path(home+"/cache").mkdir(exist_ok=True)
                Path(home+"/cache/trivy").symlink_to(os.environ["STACKLAB_TEST_TRIVY_CACHE"], target_is_directory=True)
        if fixture:
            module = home + "/picker.so"
            flags = subprocess.check_output(["pkg-config", "--cflags", "--libs", "gtk+-3.0"], text=True).split()
            subprocess.run(["cc", "-shared", "-fPIC", "-o", module, ROOT/"scripts/check-volume-picker.c", *flags], check=True)
            profile.update(GTK_MODULES=module, GTK_USE_PORTAL="0", STACKLAB_UI_FIXTURE=fixture,
                           STACKLAB_UI_ARCHIVE=home+"/"+fixture+".slvolume")
            if compose:
                path = Path(home)/"compose.yaml"
                original = (f"name: {fixture}\n# keep this comment\nservices:\n"
                            "  web:\n    image: alpine:3.21\n    depends_on: [db]\n"
                            '    ports: ["127.0.0.1:18337:80"]\n    volumes: ["data:/srv"]\n'
                            "    environment: {TOKEN: '${TOKEN}'}\n"
                            "  db: {image: 'alpine:3.21'}\nvolumes:\n  data: {}\n")
                path.write_text(original)
                (Path(home)/".env").write_text("TOKEN=fixture-secret\n")
                profile["STACKLAB_UI_ARCHIVE"] = str(path)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print("Opening the isolated debug workspace. Leave the window untouched during the test.", flush=True)
        with subprocess.Popen([APP], env=profile, cwd=ROOT) as app:
            try:
                deadline = time.monotonic() + 90
                while not complete.wait(0.2):
                    if app.poll() is not None or time.monotonic() >= deadline:
                        raise SystemExit(f"No desktop result. Exit code {app.poll()}. Check display access and the debug build.")
                if preview and result.get("passed") is True:
                    print("Simulated response ready. Close the window when done.", flush=True)
                    app.wait()
            finally:
                app.terminate()
                try:
                    app.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    app.kill()
                server.shutdown()
        if compose and result.get("passed") is True and path.read_text() != original.replace("/srv", "/changed"):
            raise SystemExit("Unexpected Compose rewrite")
    if result.get("passed") is not True:
        raise SystemExit("Dialog check failed at " + str(result.get("step", "startup")))
    if preview:
        return
    if phase == "images":
        print("PASS: image digest and Trivy report.")
        return
    if phase:
        print("PASS: desktop API library " + phase)
        return
    if compose:
        print("PASS: Compose import, preview, edit, validation, save and unchanged surrounding YAML.")
        return
    if fixture:
        print("PASS: desktop volume backup, restore, name validation and dialog cancellation.")
        return
    print("PASS: simulated Tauri API checks, collection execution, container dialogs, focus, cancellation, conflicts, refresh and recreation.")


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--preview-response"]:
            main(preview=True)
        elif sys.argv[1:] == ["--image-tools"]:
            main(phase="images")
        elif sys.argv[1:] == ["--library"]:
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
                for phase in ("create", "reopen"):
                    main(library_home=home, phase=phase)
        elif sys.argv[1:] == ["--compose"]:
            main("sl-ui-" + secrets.token_hex(12), compose=True)
        elif sys.argv[1:] == ["--volume"]:
            docker = ["docker", "--host", "unix://" + os.environ["XDG_RUNTIME_DIR"] + "/stacklab-runtime/docker.sock", "volume"]
            fixture = "sl-ui-" + secrets.token_hex(12)
            subprocess.run([*docker, "create", fixture], check=True)
            copy = fixture + "-copy"
            def shell(volume, command):
                subprocess.run([*docker[:-1], "run", "--pull=never", "--rm", "--network=none",
                                "-v", volume+":/data", "alpine:3.21", "sh", "-ec", command], check=True)
            try:
                shell(fixture, "echo verified >/data/check")
                main(fixture)
                for name in (fixture, copy):
                    subprocess.run([*docker, "inspect", name], stdout=subprocess.DEVNULL, check=True)
                    shell(name, 'test "$(cat /data/check)" = verified')
                print("PASS: native save and open pickers, source and restored file contents.")
            finally:
                if subprocess.run([*docker, "inspect", copy], capture_output=True).returncode == 0:
                    subprocess.run([*docker, "rm", copy], check=True)
                subprocess.run([*docker, "rm", fixture], check=True)
        else:
            main()
    except PermissionError as error:
        raise SystemExit(f"Desktop test access denied ({error}). Run from your desktop terminal.") from None
    except OSError as error:
        raise SystemExit(f"Could not start desktop test ({error}). Check that port {PORT} is free.") from None
