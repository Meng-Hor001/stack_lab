import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import "@xterm/xterm/css/xterm.css";
import { engine as defaultEngine, dockerDesktop, runtimeClient, type Container } from "../inventory";
import { connectShell } from "../ipc/terminal";
import { commandError } from "../ipc/errors";
import { onThemeChange, terminalColors } from "../state/theme";

import type { KeyTask, SshTarget } from "../ipc/client";

type Props = {task?:KeyTask; ssh?:SshTarget; row:Container | null; shell:"sh" | "bash"; active:boolean};
export default function ShellPane({row, shell, active, ssh, task}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const instance = useRef<{term:Terminal; fit:FitAddon; search:SearchAddon} | null>(null);
  const [status, setStatus] = useState("Connecting…");
  const [message, tell] = useState("");
  const [attempt, restart] = useState(0);
  const [fontSize, scale] = useState(14);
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
    const fit = new FitAddon(), search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);
    term.open(host.current);
    instance.current = {term,fit,search};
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
      if (e.type !== "keydown" || !(e.ctrlKey || e.metaKey) || !e.shiftKey) return true;
      if (e.code === "KeyF") find.current?.focus();
      else if (e.code === "KeyC" && term.hasSelection()) void copy();
      else return true;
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
    term.options.fontSize = fontSize;
    fit.fit();
    term.focus();
  }, [active, fontSize, attempt]);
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
  function match(previous = false) {
    const query = find.current?.value;
    const addon = instance.current?.search;
    if (!query || !addon) return;
    tell((previous ? addon.findPrevious(query) : addon.findNext(query)) ? "" : "No match");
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
      <input type="search" aria-label="Search terminal" placeholder="Find in terminal" ref={find}
        onChange={e => { if (!e.target.value) instance.current?.search.clearDecorations(); }}
        onKeyDown={e => {
          if (e.key === "Enter") match(e.shiftKey);
          if (e.key === "Escape") instance.current?.term.focus();
        }}/>
      <button className="plain" aria-label="Previous match" onClick={() => match(true)}>↑</button>
      <button className="plain" aria-label="Next match" onClick={() => match()}>↓</button>
      <button className="plain" aria-label="Decrease font size" disabled={fontSize <= 10} onClick={() => scale(n => n-1)}>A−</button>
      <button className="plain" aria-label="Increase font size" disabled={fontSize >= 24} onClick={() => scale(n => n+1)}>A+</button>
      <button className="plain" onClick={copy}>Copy</button>
      <button className="plain" onClick={() => { instance.current?.term.clear(); instance.current?.term.focus(); }}>Clear</button>
      {row && !dockerDesktop && <button className="plain" title="Open /bin/sh in an external terminal" onClick={external}>External ↗</button>}
    </div>
  </div>;
}
