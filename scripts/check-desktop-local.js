// Loaded only by check-desktop-local.py in an isolated debug desktop profile.
sessionStorage.setItem("stacklab.simulated", "yes");
window.addEventListener("load", async () => {
  let step = "simulated workspace";
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function wait(name, check) {
    step = name;
    for (let i = 0; i < 100; i++) {
      const value = check();
      if (value) return value;
      await sleep(50);
    }
    throw Error(name);
  }
  const find = (selector, text) => wait(text || selector, () =>
    [...document.querySelectorAll(selector)].find(el => el.getClientRects().length &&
      !el.disabled && (!text || el.textContent.trim() === text)));
  async function click(selector, text) {
    if (!document.querySelector('[aria-label="Reset demo"]') ||
        sessionStorage.getItem("stacklab.simulated") !== "yes") throw Error("Demo required");
    const el = await find(selector, text);
    el.scrollIntoView({block:"nearest"});
    el.focus();
    el.click();
    await sleep(150);
  }
  const dialog = () => document.querySelector("dialog[open]");
  async function menu(action) {
    await click('[data-selected=true] [data-action=more]');
    await click(".action-menu button", action);
    return find("dialog[open]");
  }
  async function submit(label) {
    await click("dialog[open] button", label);
    await wait(label + " closed", () => !dialog());
  }
  async function fill(name, value) {
    const input = await find('dialog[open] input[name="'+name+'"]');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", {bubbles:true}));
  }
  const report = passed => fetch("/RESULT_TOKEN", {method:"POST",body:JSON.stringify({passed,step})});
  try {
    await wait(step, () => window.__TAURI__ && document.querySelector('[aria-label="Reset demo"]'));
    await click('.side-link[aria-label="API client"]');
    await find('.api-client [aria-label="New request"]');
    await wait("demo health request", () => document.querySelector('.api-editor:not([hidden]) [aria-label="Request URL"]')?.value.endsWith("/health"));
    if (window.previewResponse) {
      const headers = await wait("Headers tab", () => [...document.querySelectorAll(".api-editor:not([hidden]) .api-tabset button")].find(b => b.textContent.startsWith("Headers")));
      headers.click();
      await click(".api-request .api-check input");
    }
    await click('.api-address button', 'Send');
    if (window.previewResponse) {
      await wait("Orders health response", () => document.querySelector(".api-response .api-status b")?.textContent.startsWith("200"));
      await find(".log-match","written by your request");
      await click(".log-title button","Filter");
      await wait("only matching log", () => document.querySelectorAll(".request-logs .log-line").length === 1);
      await click(".log-controls button","Export");
      const preview = await find('[aria-label="Export preview"]');
      await wait("matching log preview", () => preview.textContent.includes("X-Request-ID=") && !preview.textContent.includes("Uvicorn"));
      await click('button[aria-label="Export format"]');
      await click('[role="option"]',"JSON (.json)");
      await wait("JSON log preview", () => JSON.parse(preview.textContent).lines.length === 1);
      await click("dialog[open] button","Cancel");
      await click(".log-controls button","Show time window");
      await wait("approximate log window", () => document.querySelectorAll(".request-logs .log-line").length === 2);
      await click(".log-controls button","1 ID match");
      await click(".log-title button","Hide filters");
      await report(true);
      return;
    }
    // The request is locked until its response arrives.
    await find('.api-response .api-status b', '200 OK');
    await click('.api-request .api-tabset button', 'Checks');
    await click('.request-checks button', 'Add check');
    const status = await find('[aria-label="Expected status"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(status, "200");
    status.dispatchEvent(new Event("input", {bubbles:true}));
    await find('.api-editor:not([hidden]) footer [data-tone=mint]', '1 of 1 checks passed');
    await click('.api-address button', 'Save');
    await submit("Save");
    await click('.api-response button', 'Compare');
    await click('.response-diff button', 'Pin this response');
    await click('.api-address button', 'Send');
    await click('.api-response button', 'Compare');
    await find('.response-diff button', 'Unpin');
    await find('.response-diff th', 'Baseline');
    await find('.response-diff th', 'Current');
    if (document.querySelector('.api-client[data-library=false]')) await click('[aria-label="Show collections"]');
    await click('[aria-label="Run Orders"]');
    await click('.run-picker label', 'GET Health check');
    await click('dialog[open] button', 'Run selected');
    await find('dialog[open] button', 'Export JSON report');
    await wait("collection passed", () => dialog().textContent.includes("Passed 200"));
    await submit("Close");
    await click('.side-link[aria-label="Containers"]');
    await click('.inventory-row b[title="stacklab-qa-api"]');
    const rename = await menu("Rename");
    await wait("rename focus", () => document.activeElement.name === "newName");
    // Exercise the native cancel event path. WebDriver separately tests physical Escape.
    if (rename.requestClose) rename.requestClose();
    else rename.dispatchEvent(new Event("cancel", {cancelable:true}));
    await wait("cancel restored focus", () => !dialog() && document.activeElement.dataset.action==="more");
    await menu("Rename");
    await fill("newName", "orders-db");
    await click("dialog[open] button", "Rename");
    await find('dialog[open] [role="alert"]', "That name is already in use.");
    await fill("newName", "dialog-check");
    await submit("Rename");
    await find('.inventory-row b[title="dialog-check"]');
    await menu("Pause");
    await submit("Pause");
    await find('[aria-label="Resume dialog-check"]');
    await click('[data-selected=true] [data-action=more]');
    await wait("paused deletion blocked", () => document.querySelector('[aria-label="Remove dialog-check"]')?.disabled);
    await click('[data-selected=true] [data-action=more]');
    await click('[aria-label="Resume dialog-check"]');
    await submit("Resume");
    await find('[aria-label="Stop dialog-check"]');
    await menu("Event history");
    await find("dialog[open] span", "resume");
    await submit("Close");
    await menu("Resource limits and restart");
    await fill("pids", "48");
    await submit("Apply");
    await menu("Resource limits and restart");
    await wait("saved PID limit", () => dialog().querySelector('[name="pids"]').value==="48");
    await submit("Cancel");
    const editor = (await menu("Edit and recreate")).querySelector(".sheet-body");
    await wait("editor starts at top", () => editor.scrollHeight > editor.clientHeight && !editor.scrollTop);
    await click("dialog[open] button", "Check conflicts");
    await find('dialog[open] [role="alert"]', "Port 18080 is already in use");
    editor.scrollTop = editor.scrollHeight;
    await wait("editor scroll", () => editor.scrollTop>0);
    await submit("Cancel");
    await menu("Edit and recreate");
    await fill("host", "");
    await fill("target", "");
    await submit("Create");
    await find('[aria-label="Start dialog-check-copy"]');
    await find('[aria-label="Stop dialog-check"]');
    await report(true);
  } catch {
    await report(false);
  }
});
