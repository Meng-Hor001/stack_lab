"""Drive the Linux Tauri binary through WebKitGTK using an isolated demo profile."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, build_opener, ProxyHandler

BASE = "http://127.0.0.1:4445"
HTTP = build_opener(ProxyHandler({}))
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"


def request(path, data=None, method=None):
    payload = None if data is None else json.dumps(data).encode()
    req = Request(BASE + path, payload, {"Content-Type": "application/json"}, method=method)
    try:
        with HTTP.open(req, timeout=30) as response:
            return json.load(response)["value"]
    except HTTPError as error:
        raise RuntimeError(error.read().decode()[:500]) from error


def wait(description, check):
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.1)
    raise RuntimeError("Timed out waiting for " + description)


def exercise(session):
    def js(expression, *args):
        return request(session + "/execute/sync", {"script": "return " + expression, "args": args})

    def find(selector, text=None):
        return js("""Array.from(document.querySelectorAll(arguments[0])).find(el =>
            el.getClientRects().length && !el.disabled &&
            (arguments[1] === null || el.textContent.trim() === arguments[1])) || null""", selector, text)

    def element(selector, text=None):
        return wait(text or selector, lambda: find(selector, text))[ELEMENT]

    def click(selector, text=None):
        request(session + "/element/" + element(selector, text) + "/click", {})

    def enter(name, value):
        field = element(f'dialog[open] [name="{name}"]')
        # WebKit cannot type in a field that is scrolled out of the dialog.
        js("arguments[0].scrollIntoView({block: 'center'})", {ELEMENT: field})
        path = session + "/element/" + field
        request(path + "/clear", {})
        request(path + "/value", {"text": value})

    def menu(action):
        click('[data-selected=true] [data-action=more]')
        click(".action-menu button", action)
        element("dialog[open] form")

    def closed():
        wait("closed dialog", lambda: js("!document.querySelector('dialog[open]')"))

    def submit(label):
        click("dialog[open] button", label)
        closed()

    click("button", "Explore demo")
    wait("demo session", lambda: js("sessionStorage.getItem('stacklab.simulated') === 'yes'"))
    # Only the in-memory workspace renders this control. Never reset it.
    element('[aria-label="Reset demo"]')
    for toggle in ("Collapse sidebar", "Expand sidebar"):
        click('.side-link[aria-label="TestLab"]')
        element('.api-client [aria-label="New request"]')
        click('.side-link[aria-label="Containers"]')
        element('.inventory-row b[title="stacklab-qa-api"]')
        click(f'[aria-label="{toggle}"]')
    click('.inventory-row b[title="stacklab-qa-api"]')
    menu("Rename")
    wait("rename focus", lambda: js("document.activeElement.name === 'newName'"))
    request(session + "/actions", {"actions": [{"type": "key", "id": "keyboard", "actions": [
        {"type": "keyDown", "value": "\ue00c"}, {"type": "keyUp", "value": "\ue00c"}]}]})
    closed()
    wait("restored focus", lambda: js("document.activeElement.dataset.action === 'more'"))
    menu("Rename")
    enter("newName", "orders-db")
    click("dialog[open] button", "Rename")
    element('dialog[open] [role="alert"]', "That name is already in use.")
    enter("newName", "dialog-check")
    submit("Rename")
    element('.inventory-row b[title="dialog-check"]')
    menu("Pause")
    submit("Pause")
    element('[aria-label="Resume dialog-check"]')
    click('[data-selected=true] [data-action=more]')
    if not js("""document.querySelector('[aria-label="Delete dialog-check"]')?.disabled"""):
        raise RuntimeError("Paused container can be removed")
    click('[data-selected=true] [data-action=more]')
    click('[aria-label="Resume dialog-check"]')
    submit("Resume")
    element('[aria-label="Stop dialog-check"]')
    menu("Event history")
    element("dialog[open] span", "resume")
    submit("Close")
    menu("Resource limits and restart")
    enter("pids", "48")
    submit("Apply")
    menu("Resource limits and restart")
    wait("updated PID limit", lambda: js("""document.querySelector('dialog[open] input[name=pids]').value === '48'"""))
    submit("Cancel")
    menu("Edit")
    wait("scrollable editor", lambda: js("""Array.from(document.querySelectorAll('dialog[open] .sheet-body'))
        .some(d => d.scrollHeight > d.clientHeight && d.scrollTop === 0)"""))
    click("dialog[open] button", "Check name and ports")
    element('dialog[open] [role="status"]', "Name and ports are free")
    js("document.querySelector('dialog[open] .sheet-body').scrollTo(0, 10000)")
    wait("editor scroll", lambda: js("document.querySelector('dialog[open] .sheet-body').scrollTop > 0"))
    enter("host", "18099")
    submit("Cancel")
    if ":18099" in js("document.querySelector('.inventory-row[data-selected=true]').textContent"):
        raise RuntimeError("A cancelled edit changed the port")
    menu("Edit")
    enter("host", "18081")
    click("dialog[open] button", "Check name and ports")
    element('dialog[open] [role="alert"]', "Port 18081 is already in use")
    enter("host", "18099")
    submit("Save changes")
    # The same container, still running and selected, with only the new port changed.
    expected = """!!document.querySelector('[aria-label="Stop dialog-check"]:enabled') &&
        document.querySelectorAll('.inventory-row b[title^="dialog-check"]').length === 1 &&
        document.querySelector('.inventory-row[data-selected=true]')?.textContent.includes('18099')"""
    try:
        wait("edited container", lambda: js(expected))
    except RuntimeError as error:
        details = js("""JSON.stringify({rows:Array.from(document.querySelectorAll('.inventory-row')).map(row => row.textContent),
            dialogs:Array.from(document.querySelectorAll('dialog[open]')).map(dialog => dialog.textContent)})""")
        raise RuntimeError(str(error) + "; UI state=" + str(details)) from error


def main():
    driver = shutil.which("WebKitWebDriver")
    binary = Path("target/release/stacklab").resolve()
    if not driver or not binary.is_file() or not os.getenv("DISPLAY"):
        raise SystemExit("Requires WebKitWebDriver, a bundled Linux build and a display.")
    # The web view can still be writing its cache here for a moment after it closes.
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
        env = dict(os.environ, HOME=home, TAURI_WEBVIEW_AUTOMATION="true",
                   XDG_CONFIG_HOME=home+"/config", XDG_DATA_HOME=home+"/data",
                   XDG_CACHE_HOME=home+"/cache", XDG_STATE_HOME=home+"/state")
        with subprocess.Popen([driver, "--port=4445"], env=env) as process:
            def ready():
                if process.poll() is not None:
                    raise RuntimeError("WebKitWebDriver exited")
                try:
                    return request("/status")["ready"]
                except URLError:
                    return False

            try:
                wait("WebKitWebDriver", ready)
                caps = {"webkitgtk:browserOptions": {"binary": str(binary), "args": []}}
                session = "/session/" + request("/session", {"capabilities": {"alwaysMatch": caps}})["sessionId"]
                try:
                    exercise(session)
                    print("Container dialog smoke test passed in the simulated workspace.")
                finally:
                    request(session, method="DELETE")
            finally:
                process.terminate()


if __name__ == "__main__":
    main()
