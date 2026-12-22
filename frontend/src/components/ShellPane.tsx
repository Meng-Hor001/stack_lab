import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { engine as defaultEngine, dockerDesktop, runtimeClient, type Container } from "../inventory";
import { connectShell, tabShortcut, type TabShortcut } from "../ipc/terminal";
import { commandError } from "../ipc/errors";
import { onThemeChange, terminalColors } from "../state/theme";

import type { KeyTask, SshTarget } from "../ipc/client";

type Props = {task?:KeyTask; ssh?:SshTarget; row:Container | null; shell:"sh" | "bash"; active:boolean;
  /** Tab commands typed inside the terminal. Without it the shell receives those keys. */
  onShortcut?: (shortcut: TabShortcut) => void;
  onStatus?: (status: string) => void};
export default function ShellPane({row, shell, active, ssh, task, onShortcut, onStatus}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<{term:Terminal; fit:FitAddon} | null>(null);
  const [status, setStatus] = useState("Connecting…");
  const [message, tell] = useState("");
  const [attempt, restart] = useState(0);
  // Read through refs so new callbacks from the parent do not reconnect the shell.
  const shortcuts = useRef(onShortcut), report = useRef(onStatus);
  shortcuts.current = onShortcut;
  report.current = onStatus;
  useEffect(() => { report.current?.(status); }, [status]);
  const local = row === null;
  const id = row?.id ?? "", started = row?.started;
  const engine = row?.runtime?.engine, server = row?.runtime?.server;

  useEffect(() => {
    if (!host.current) return;
    if (!local && (!engine || !server || !started)) return;
    const term = new Terminal({
      fontFamily:'"IBM Plex Mono", "Liberation Mono", monospace',
      fontSize:14, lineHeight:1.2, scrollback:4000, cursorBlink:true, disableStdin:true,
      ...terminalColors(),
      linkHandler:{activate: () => {}},
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    instance.current = {term,fit};
    if (host.current.clientWidth) fit.fit();
    setStatus("Connecting…");
    tell("");
    const size = {cols:term.cols, rows:term.rows};
    const session = connectShell(runtimeClient(engine ?? defaultEngine), id,
      task ? {...size,task} : ssh ? {...size, ssh} : local ? {...size, local:true} : {...size, server:server!, started:started!, shell}, {
        ready: () => {
          term.options.disableStdin = false;
          setStatus("Connected");
          if (host.current?.clientWidth) term.focus();
        },
        write: (bytes, done) => term.write(bytes, done),
        ended: message => {
          setStatus(message);
          term.options.disableStdin = true;
          term.options.cursorBlink = false;
        },
      });
    term.onData(session.type);
    term.onResize(({cols,rows}) => session.resize(cols,rows));
    term.attachCustomKeyEventHandler(e => {
      if (e.type !== "keydown") return true;
      const tab = shortcuts.current && tabShortcut(e);
      if (tab) {
        e.preventDefault();
        shortcuts.current?.(tab);
        return false;
      }
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.code !== "KeyC" || !term.hasSelection()) return true;
      void copy();
      e.preventDefault();
      return false;
    });
    const observer = new ResizeObserver(() => {
      if (host.current?.clientWidth && host.current.clientHeight) fit.fit();
    });
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      session.close();
      instance.current = null;
      term.dispose();
    };
  }, [task, ssh, local, engine, server, id, started, shell, attempt]);

  useEffect(() => {
    if (!active || !instance.current) return;
    const {term,fit} = instance.current;
    fit.fit();
    term.focus();
  }, [active, attempt]);
  useEffect(() => onThemeChange(() => {
    if (instance.current) Object.assign(instance.current.term.options, terminalColors());
  }), []);
  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => tell(""), 2500);
    return () => clearTimeout(timeout);
  }, [message]);

  async function copy() {
    const selected = instance.current?.term.getSelection();
    if (!selected) return tell("Select terminal text first.");
    try { await navigator.clipboard.writeText(selected); tell("Copied"); }
    catch { tell("Clipboard unavailable"); }
  }
  async function external() {
    if (!engine || !server) return;
    try { await runtimeClient(engine).containerTool(id, server, "terminal"); }
    catch (e) { tell(commandError(e).message); }
  }
  return <div className="shell-pane" hidden={!active}>
    <div className="shell-screen" ref={host}/>
    <div className="shell-controls">
      <span role="status" className={status === "Connected" ? "text-mint" : "text-soft"} title={message || status}>
        <i className="size-2 rounded-full bg-current shrink-0"/>
        <b className="truncate">{message || ((ssh || task) && status === "Connected" ? "SSH running" : status)}</b>
      </span>
      {!task && status !== "Connected" && status !== "Connecting…" && <button onClick={() => restart(n => n+1)}>Reconnect</button>}
      {row ? <small title={row.name}>{row.runtime?.label} / {row.name}</small> : <small>{task ? task.name : ssh ? ssh.host : "This computer"}</small>}
      {row && !dockerDesktop && <button className="plain ml-auto" title="Open /bin/sh in an external terminal" onClick={external}>External ↗</button>}
    </div>
  </div>;
}
