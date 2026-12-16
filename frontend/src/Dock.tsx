import { useEffect, useRef, useState } from "react";
import { demo, type Container } from "./inventory";
const example = [
  "10:41:08.311   INFO   Started server process [1]",
  "10:41:08.312   INFO   Waiting for application startup.",
  "10:41:08.314   INFO   Application startup complete.",
  "10:41:08.316   INFO   Uvicorn running on 0.0.0.0:8000",
  "10:42:17.443   INFO   GET /health HTTP/1.1 200 OK",
];
export function Dock({
  row,
  open,
  visible,
}: {
  row?: Container;
  visible: boolean;
  open: { host: string; logs: boolean };
}) {
  const [collapsed, set] = useState(false),
    [tab, pick] = useState("Body"),
    [method, choose] = useState("GET");
  const host = row?.ports.find((p) => p.target.endsWith("/tcp"))?.host;
  const urlFor = (h: string) => "http://127.0.0.1:" + h + "/health";
  const [url, edit] = useState(host ? urlFor(host) : "");
  const fixture = demo && row?.id.startsWith("8f2c9a14d7b1");
  const [result, respond] = useState(fixture ? "200 OK" : ""),
    [expanded, expand] = useState(false);
  const [logs, line] = useState<string[]>(fixture ? example : []);
  const [copied, copy] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const [draft, write] = useState<Record<string, string>>({});
  const body = result === "200 OK" ? { status: "ok" } : { error: "Not found" };
  useEffect(() => {
    if (open.host) {
      edit(urlFor(open.host));
      address.current?.focus();
      expand(false);
    }
    if (open.logs) expand(true);
  }, [open]);
  const [live, setLive] = useState<{
    status: string;
    ms: number;
    bytes: number;
    body: string;
  }>();
  const [pending, wait] = useState(false);
  const [logState, setLogState] = useState(
    "View logs to fetch the latest 200 lines.",
  );
  const [filter, setFilter] = useState("");
  const [follow, setFollow] = useState(true);
  const logBusy = useRef(false);
  const filtered = logs.filter((l) =>
    l.toLowerCase().includes(filter.toLowerCase()),
  );
  async function loadLogs() {
    if (!row || demo || logBusy.current || document.hidden) return;
    logBusy.current = true;
    setLogState("Reading logs…");
    try {
      line(
        await window.__TAURI__!.core.invoke<string[]>("recent_logs", {
          id: row.id,
        }),
      );
      setLogState("No recent logs.");
    } catch (e) {
      line([]);
      setLogState(String(e));
    } finally {
      logBusy.current = false;
    }
  }
  useEffect(() => {
    if (!visible || !expanded || !follow || demo) return;
    void loadLogs();
    const timer = setInterval(() => void loadLogs(), 2000);
    return () => clearInterval(timer);
  }, [visible, expanded, follow]);
  async function send() {
    if (!visible || !row || pending) return;
    if (!demo) {
      wait(true);
      setLive(undefined);
      respond("");
      try {
        setLive(
          await window.__TAURI__!.core.invoke("health", { id: row.id, url }),
        );
        await loadLogs();
      } catch (e) {
        respond(String(e));
      } finally {
        wait(false);
      }
      return;
    }
    if (
      !host ||
      row.state !== "running" ||
      !row.ports.some((p) => url.startsWith("http://127.0.0.1:" + p.host + "/"))
    ) {
      respond("No running fixture at this address");
      return;
    }
    const ok = fixture && method === "GET" && url === urlFor("18080");
    respond(ok ? "200 OK" : "404 Not Found");
    line((old) => [
      ...old.slice(-199),
      new Date().toISOString().slice(11, 23) +
        "   INFO   " +
        method +
        " request " +
        (ok ? "200" : "404"),
    ]);
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.ctrlKey &&
        e.key === "Enter" &&
        !document.querySelector("dialog[open]")
      )
        send();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  return (
    <section className="dock">
      <div className="bar">
        <img src="/icons/request.svg" alt="" />
        <h2>Request</h2>
        <code>{row?.name}</code>
        <button className="push plain" onClick={() => set(!collapsed)}>
          {collapsed ? "Expand" : "Collapse"} details{" "}
          <img alt="" src="/icons/chevron.svg" />
        </button>
      </div>
      <div className="address">
        <select
          disabled={!demo}
          aria-label="Method"
          value={method}
          onChange={(e) => choose(e.target.value)}
        >
          {["GET", "POST", "PUT", "PATCH", "DELETE"].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <div className="url">
          <input
            aria-label="Request URL"
            ref={address}
            value={url}
            placeholder="Select a published TCP port"
            onChange={(e) => edit(e.target.value)}
          />
          {host && url === urlFor(host) && (
            <code aria-hidden="true">
              http://127.0.0.1:<u>{host}</u>/health
            </code>
          )}
        </div>
        <button
          onClick={() => {
            pick("Auth");
            set(false);
          }}
        >
          Auth　None <img alt="" src="/icons/chevron.svg" />
        </button>
        <button disabled={pending || !row} className="primary" onClick={send}>
          {pending ? "Sending…" : "Send"} <kbd>Ctrl+Enter</kbd>
        </button>
      </div>
      {!collapsed && (
        <>
          <div className="tabs">
            {["Params", "Headers", "Auth", "Body"].map((t) => (
              <button key={t} onClick={() => pick(t)} aria-pressed={tab === t}>
                {t}
              </button>
            ))}
          </div>
          <div className="editor">
            {tab === "Body" && method === "GET" ? (
              <>
                {demo
                  ? "No request body"
                  : "GET /health only · No credentials or redirects"}{" "}
                <code className="push">GET</code>
              </>
            ) : tab === "Auth" ? (
              "None · No credentials sent"
            ) : (
              <textarea
                aria-label={tab}
                placeholder={tab + " draft"}
                value={draft[tab] || ""}
                onChange={(e) => write({ ...draft, [tab]: e.target.value })}
              />
            )}
          </div>
        </>
      )}
      <div className="results">
        {!expanded && (
          <article>
            <div className="bar">
              <h2>Response</h2>
              {live && (
                <>
                  <b
                    className={live.status.startsWith("2") ? "mint" : "danger"}
                  >
                    {live.status}
                  </b>
                  <code>
                    {live.ms} ms　{live.bytes} B
                  </code>
                </>
              )}
              {result && (
                <>
                  <b className={result === "200 OK" ? "mint" : "danger"}>
                    {result}
                  </b>
                  {result === "200 OK" && <code>23 ms　15 B</code>}
                </>
              )}
              <button
                disabled={
                  !live &&
                  !result.startsWith("200") &&
                  !result.startsWith("404")
                }
                className="plain push"
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    live?.body ?? JSON.stringify(body),
                  );
                  copy(true);
                  setTimeout(() => copy(false), 1500);
                }}
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            {live ? (
              <pre>{live.body || "(empty response)"}</pre>
            ) : result.startsWith("200") || result.startsWith("404") ? (
              <>
                <div className="sub">
                  Body<code className="push">JSON</code>
                </div>
                <pre>
                  <i>1</i>
                  {"{"}
                  {"\n"}
                  <i>2</i> <em>"{Object.keys(body)[0]}"</em>:
                  <span className="mint">"{Object.values(body)[0]}"</span>
                  {"\n"}
                  <i>3</i>
                  {"}"}
                </pre>
                <footer>application/json</footer>
              </>
            ) : (
              <p>
                {demo
                  ? "Send a simulated request to a running fixture."
                  : "Send GET /health to a published local TCP port."}
              </p>
            )}
          </article>
        )}
        <article>
          <div className="bar">
            <h2>Recent logs · time match</h2>
            <code>{row?.name}</code>
            <button
              className="plain push"
              onClick={() => {
                if (!expanded) setFollow(true);
                if (expanded) setFilter("");
                expand(!expanded);
              }}
            >
              {expanded ? "Show response" : "Open logs"}
            </button>
          </div>
          {expanded && (
            <div className="logtools">
              <input
                type="search"
                value={filter}
                placeholder="Filter log lines"
                aria-label="Filter log lines"
                onChange={(e) => setFilter(e.target.value)}
              />
              <code>
                {filtered.length} / {logs.length} lines · latest 200
              </code>
              <button onClick={() => setFollow(!follow)}>
                {follow ? "Pause" : "Resume"}
              </button>
              <button disabled={demo} onClick={() => void loadLogs()}>
                Refresh
              </button>
            </div>
          )}
          <pre>
            {!!logs.length && !filtered.length && "No matching lines"}
            {filtered.map((l, i) =>
              !demo ? (
                <div key={i}>{l}</div>
              ) : (
                <div key={i}>
                  <i>{l.slice(0, 12)}</i>
                  <span className="mint">INFO</span>　 {l.slice(22)}
                </div>
              ),
            )}
            {!logs.length && (demo ? "No recent logs." : logState)}
          </pre>
          <footer>
            UTC · Engine timestamps{" "}
            {logs.length >= 200 && " · History limited to 200 lines"}{" "}
            {expanded &&
              (!follow
                ? " · Paused"
                : demo
                  ? " · Demo"
                  : " · Following every 2 s")}
          </footer>
        </article>
      </div>
    </section>
  );
}
