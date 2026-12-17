import { useRef, useState } from "react";
import { demo } from "../inventory";

function draft(id: number) {
  const example = demo && id === 1;
  return { id, name: example ? "QA server" : "", host: example ? "qa-01.stacklab.test" : "",
    user: example ? "devops" : "", port: "22" };
}

function TerminalIcon() {
  return <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="m5 6 6 6-6 6m8 0h6"/>
  </svg>;
}

export function SshProfile({ workspace, back }: { workspace: string; back: () => void }) {
  const [hosts, setHosts] = useState([draft(1)]);
  const [selected, select] = useState(1);
  const [query, search] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const current = hosts.find(item => item.id === selected)!;
  const visible = hosts.filter(item =>
    [item.name, item.host, item.user, "Host " + item.id].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  function field(key: "name" | "host" | "user" | "port") {
    return { value: current[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = event.target.value;
      setHosts(hosts.map(item => item === current ? { ...item, [key]: value } : item));
    }};
  }
  function add() {
    const id = hosts[hosts.length - 1].id + 1;
    setHosts([...hosts, draft(id)]);
    select(id);
    search("");
    nameInput.current?.focus();
  }
  return <main className="min-w-0 overflow-auto bg-[#0d131c]">
    <div className="mx-auto max-w-[1280px] p-6 xl:p-8">
      <button className="plain px-0 text-soft hover:text-mint" onClick={back}>← Containers</button>
      <div className="mt-3 mb-7 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight">SSH hosts</h1>
          <p className="mx-0 mt-2 mb-0 truncate">{workspace} workspace</p>
        </div>
        <button className="primary h-11 rounded-xl border-0 px-5" onClick={add}><span className="text-2xl">+</span> New host</button>
      </div>
      <div className="grid items-start gap-6 min-[900px]:grid-cols-[minmax(255px,1fr)_minmax(0,2fr)]">
        <aside className="min-w-0">
          <label className="flex items-center gap-3 rounded-xl border border-edge bg-panel px-4 focus-within:border-mint">
            <img src="/icons/search.svg" alt=""/>
            <input className="h-12 w-full border-0 bg-transparent px-0 focus-visible:outline-none" type="search" aria-label="Search hosts" placeholder="Search hosts" value={query} onChange={e => search(e.target.value)}/>
          </label>
          <h2 className="my-5 flex justify-between text-sm font-medium tracking-wide text-soft">Session drafts <span>{visible.length}</span></h2>
          <div className="grid max-h-[45vh] gap-2 overflow-auto">
            {visible.map(item => <button key={item.id} aria-pressed={selected === item.id} onClick={() => select(item.id)}
              className="h-auto w-full justify-start gap-3 rounded-xl border-line bg-panel p-4 text-left aria-pressed:border-[#469b91] aria-pressed:bg-[#153032]">
              <span className="size-10 shrink-0 justify-center rounded-xl bg-mint/10 text-mint"><TerminalIcon/></span>
              <span className="min-w-0 flex-col items-start gap-1">
                <strong className="w-full truncate text-lg">{item.name || "Host " + item.id}</strong>
                <small className="w-full truncate font-mono text-sm text-soft">{item.host ? (item.user ? item.user + "@" : "") + item.host : "No address yet"}</small>
              </span>
            </button>)}
            {!visible.length && <p className="mx-0">No matching hosts</p>}
          </div>
          <p className="mx-1 mt-5 text-sm leading-6">Drafts clear when you switch workspaces or restart StackLab.</p>
        </aside>
        <form autoComplete="off" onSubmit={e => e.preventDefault()}
          onReset={() => setHosts(hosts.map(item => item === current ? draft(item.id) : item))}
          className="min-w-0 overflow-hidden rounded-2xl border border-line bg-panel shadow-xl">
          <div className="flex items-center gap-4 border-b border-line bg-linear-to-r from-[#193638] to-panel p-6">
            <span className="size-12 shrink-0 justify-center rounded-xl border border-mint/25 bg-mint/10 text-mint"><TerminalIcon/></span>
            <div className="min-w-0">
              <h2 className="truncate text-xl">{current.name || "Host " + current.id}</h2>
              <div className="mt-1 truncate font-mono text-sm text-soft">{current.user || "user"}@{current.host || "hostname"}:{current.port || "22"}</div>
            </div>
            <span className="ml-auto rounded-full bg-mint/10 px-3 py-1 text-sm text-mint">Preview</span>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_104px] gap-5 p-6 text-soft [&_input]:mt-2 [&_input]:block [&_input]:h-12 [&_input]:w-full [&_input]:rounded-xl [&_input]:px-4 [&_input]:text-ink">
            <label className="col-span-2">Profile name<input ref={nameInput} placeholder="Production server" {...field("name")}/></label>
            <label>Host<input placeholder="Hostname or IP address" spellCheck={false} {...field("host")}/></label>
            <label>Port<input type="number" min={1} max={65535} {...field("port")}/></label>
            <label className="col-span-2">Username<input placeholder="devops" spellCheck={false} {...field("user")}/></label>
            <div className="col-span-2 flex items-center gap-3 rounded-xl border border-line bg-field p-4">
              <svg aria-hidden="true" className="text-mint" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="8" cy="12" r="5"/><path d="M13 12h9m-2 0v4m-4-4v3"/></svg>
              Authentication <b className="ml-auto text-ink">SSH agent</b>
            </div>
          </div>
          <div className="border-t border-line p-6">
            <p className="mx-0 mt-0 mb-5 text-sm">SSH connections and Docker access are unavailable in this preview.</p>
            <div className="flex justify-between gap-2">
              <button className="plain h-11 text-soft" type="reset">Reset draft</button>
              <button className="primary h-11 rounded-xl border-0 px-5" disabled>Connect SSH</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </main>;
}
