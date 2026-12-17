import { healthUrl } from "../domain/containers";
import { commandError } from "../ipc/errors";
import { demoRequest, example, fixtureService } from "../demo/requests";
import { ResponseBody } from "./ResponseBody";
import { useEffect, useRef, useState } from "react";
import { demo, runtimeClient, engine, type HealthResponse, type Container } from "../inventory";
export function Dock({
  row,
  open,
  visible,
  offline,
}: {
  row?: Container;
  visible: boolean;
  offline: boolean;
  open: { host: string; logs: boolean };
}) {
  const client = runtimeClient(row?.runtime?.engine ?? engine);
  const url = healthUrl(row, open.host);
  const fixture = demo && fixtureService(row);
  const [result, respond] = useState(""),
    [expanded, expand] = useState(false);
  const [logs, line] = useState<string[]>(fixture ? example : []);
  const [copied, copy] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const body = result === "200 OK" ? { status: "ok" } : { error: "Not found" };
  useEffect(() => {
    if (open.host && !open.logs) {
      address.current?.focus();
      expand(false);
    }
    if (open.logs) expand(true);
  }, [open]);
  const [live, setLive] = useState<HealthResponse>();
  const [pending, wait] = useState(false);
  const [logState, setLogState] = useState(
    "View logs to fetch the latest 200 lines.",
  );
  const [filter, setFilter] = useState("");
  const [follow, setFollow] = useState(true);
  const logBusy = useRef(false);
  const logRevision = useRef(0);
  useEffect(() => {
    return () => { logRevision.current++; };
  }, [visible, follow, expanded]);
  const filtered = logs.filter((l) =>
    l.toLowerCase().includes(filter.toLowerCase()),
  );
  async function loadLogs() {
    if (!row || offline || demo || logBusy.current || document.hidden) return;
    const revision = logRevision.current;
    logBusy.current = true;

    try {
      const next = await client.recentLogs(row.id);
      if (revision !== logRevision.current) return;
      line(next);
      setLogState("No recent logs.");
    } catch (e) {
      if (revision !== logRevision.current) return;
      line([]);
      setLogState(commandError(e).message);
    } finally {
      logBusy.current = false;
    }
  }
  useEffect(() => {
    if (!visible || !expanded || !follow || demo) return;
    void loadLogs();
    const timer = setInterval(() => void loadLogs(), 2000);
    const resume = () => { if (!document.hidden) void loadLogs(); };
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [visible, expanded, follow]);
  async function send() {
    if (offline || !visible || !url || row?.state !== "running" || pending) return;
    if (!demo) {
      expand(false);
      wait(true);
      setLive(undefined);
      respond("");
      try {
        setLive(
          await client.health(row.id, url),
        );
      } catch (e) {
        respond(commandError(e).message);
      } finally {
        wait(false);
      }
      return;
    }
    expand(false);
    const response = demoRequest(row, "GET", url);
    respond(response?.status ?? "No running fixture at this address");
    if (response) line(old => [...old.slice(-199), response.log]);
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
    <section className="flex min-w-0 min-h-0 flex-col overflow-auto border-t border-edge">
      <div className="panel-bar">
        <img src="/icons/request.svg" alt="" />
        <h2>Container health</h2>
        <code>{row?.name}</code>
      </div>
      <div className="flex items-center gap-2 px-5 flex-none h-14 *:h-9 max-[961px]:px-2">
        <div className="relative min-w-0 flex-1">
          <input className="peer h-full w-full font-mono"
            aria-label="Request URL"
            ref={address}
            value={url}
            placeholder="No eligible IPv4 TCP port on a running container"
            readOnly
          />
        </div>
        <button disabled={pending || offline || !url || row?.state !== "running"} className="primary w-[208px] justify-between max-[1191px]:w-auto" onClick={send}>
          {pending ? "Sending…" : "Check health"} <kbd className="rounded border border-[#317b68] px-2 text-base max-[1191px]:hidden">Ctrl+Enter</kbd>
        </button>
      </div>
      <div className="flex min-h-[155px] border-t border-edge flex-1 bg-field">
        {!expanded && (
          <article className="flex min-w-0 min-h-0 flex-col flex-1 overflow-auto [&_footer]:mt-auto [&_footer]:pb-3.5 [&_footer]:font-mono">
            <div className="panel-bar h-11! overflow-auto whitespace-nowrap max-[961px]:[&_code]:hidden">
              <h2>Response</h2>
              {live && (
                <>
                  <b
                    className={live.status.startsWith("2") ? "text-mint" : "text-danger"}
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
                  <b className={result === "200 OK" ? "text-mint" : "text-danger"}>
                    {result.startsWith("200") || result.startsWith("404") ? result : "Request failed"}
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
                className="plain ml-auto"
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
            {result && !result.startsWith("200") && !result.startsWith("404") ? (
              <p role="alert" className="text-danger wrap-anywhere">{result}</p>
            ) : live ? (
              <ResponseBody body={live.body} demo={false} />
            ) : result.startsWith("200") || result.startsWith("404") ? (
              <ResponseBody body={JSON.stringify(body, null, 2)} demo />
            ) : (
              <p>
                {demo
                  ? "Send a simulated request to a running fixture."
                  : "Send GET /health to a published local TCP port."}
              </p>
            )}
          </article>
        )}
        <article className="flex min-w-0 min-h-0 flex-col flex-1 overflow-auto [&_footer]:mt-auto [&_footer]:pb-3.5 [&_footer]:font-mono border-l border-edge">
          <div className="panel-bar h-11! overflow-auto whitespace-nowrap max-[961px]:[&_code]:hidden">
            <h2>Recent logs</h2>
            <code>{row?.name}</code>
            <button
              className="plain ml-auto"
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
            <div className="flex flex-none items-center gap-3 overflow-auto px-5 py-1.5 whitespace-nowrap">
              <input className="flex-1"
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
              <button disabled={demo || offline} onClick={() => void loadLogs()}>
                Refresh
              </button>
            </div>
          )}
          <pre className="overflow-auto px-5 text-base leading-6 [&_span]:inline pt-[15px]">
            {!!logs.length && !filtered.length && "No matching lines"}
            {filtered.map((l, i) =>
              !demo ? (
                <div key={i}>
                  {/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z /.test(l) ? <>
                    <i title={l.split(" ")[0]} className="mr-[22px] inline-block text-muted not-italic">{l.slice(11,23)}</i>
                    {l.slice(l.indexOf(" ") + 1)}
                  </> : l}
                </div>
              ) : (
                <div key={i}>
                  <i className="mr-[22px] inline-block text-muted not-italic">{l.slice(0, 12)}</i>
                  <span className="text-mint">INFO</span>　 {l.slice(22)}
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
