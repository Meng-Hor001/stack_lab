import { useEffect, useMemo, useState } from "react";
import { demo, label, resourceInventory, runtimeClient } from "../inventory";
import { entries, type Page, type ResourcePage, type Resources } from "../domain/resources";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";

const columns = {
  Images: ["Repository", "Tag", "Image ID", "Size"],
  Networks: ["Name", "Driver", "Scope", "Attached"],
  Volumes: ["Volume / destination", "Type / driver", "Usage", "Attached"],
};
const grid = "grid grid-cols-[33%_24%_21%_22%] items-center px-5 min-w-[570px] w-full border-b border-line *:truncate *:pr-2";

type Group = { runtime: string; data: Resources };
export function ResourceView({ page, navigate, header }: {
  page: ResourcePage; navigate: (next: Page) => void; header: React.ComponentProps<typeof Header>;
}) {
  const [groups, setGroups] = useState<Group[]>();
  const [failed, fail] = useState<string[]>([]);
  const sources = header.sources;
  const [revision, renew] = useState(0);
  useEffect(() => {
    const sync = () => {
      if (!document.hidden && !document.querySelector("dialog[open]")) renew(old => old + 1);
    };
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);
  useEffect(() => {
    let current = true;
    setGroups(undefined);
    fail([]);
    if (header.busy || !sources?.length) return;
    void Promise.allSettled(sources.map(async source => {
      const data = await (demo ? resourceInventory() : runtimeClient(source.engine).resourceInventory());
      if (data.server !== source.server) throw Error("Engine changed");
      return { runtime: source.label, data };
    })).then(results => {
      if (!current) return;
      setGroups(results.flatMap(result => result.status === "fulfilled" ? [result.value] : []));
      fail(results.flatMap((result,i) => result.status === "rejected" ? [sources[i].label] : []));
    });
    return () => { current = false; };
  }, [sources, header.busy, revision]);
  const busy = header.busy || (!!sources?.length && !groups);
  return <>
    <Header {...header} busy={busy} />
    <Sidebar page={page} navigate={navigate} />
    <main className="min-w-0 min-h-0 flex flex-col">
      <div className="panel-bar border-b border-line">
        <h1>{page}</h1>
        <b className="rounded-md border border-edge px-3 py-1 text-mint">Preview</b>
        <code>Read-only inventory</code>
      </div>
      {!busy && !sources?.length && <p role="alert">No connected runtimes. Open Engine Center or refresh.</p>}
      {!!failed.length && <p role="alert">Inventory unavailable for {failed.join(", ")}. Refresh to retry.</p>}
      {busy && <p role="status">Loading inventory…</p>}
      {groups?.some(g => g.data.references === null) && <p role="alert" className="text-danger">
        Attachment scan incomplete. Unknown usage does not mean unused.
      </p>}
      {!busy && !!groups?.length && <InventoryTable key={page} page={page} groups={groups} />}
    </main>
  </>;
}

function InventoryTable({ page, groups }: { page: ResourcePage; groups: Group[] }) {
  const [query, search] = useState("");
  const [selected, select] = useState("");
  const rows = useMemo(() => groups.flatMap(({runtime,data}) =>
    entries(data, page).map(entry => ({ ...entry, runtime, key: JSON.stringify([runtime,entry.key]),
      unknown: data.references === null }))), [groups, page]);
  const visible = rows.filter(r => [r.runtime, r.key, ...r.cells, ...r.services.map(s => s.name)]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const active = visible.find(r => r.key === selected) ?? visible[0];
  const prompt = "Search " + page.toLowerCase();
  return <div className="grid grid-cols-[minmax(0,1fr)_min(376px,40%)] flex-1 min-h-0 max-[961px]:grid-cols-1 max-[961px]:grid-rows-2">
    <section className="flex flex-col min-w-0 min-h-0">
      <div className="panel-bar bg-transparent!">
        <input type="search" aria-label={prompt} placeholder={prompt} value={query}
          className="w-[312px] bg-[url(/icons/search.svg)] bg-position-[10px_center] bg-no-repeat pl-[30px]"
          onChange={e => search(e.target.value)} />
      </div>
      <div className="overflow-auto flex-1">
        <div className={grid + " sticky top-0 bg-panel h-8 text-soft text-xs"}>
          {columns[page].map(c => <b key={c}>{c}</b>)}
        </div>
        {visible.map(r => <button key={r.key} aria-pressed={active === r}
          className={grid + " h-14 rounded-none border-x-0 border-t-0 bg-transparent text-left aria-pressed:bg-[#183b3c] aria-pressed:shadow-[inset_2px_0_var(--color-mint)]"}
          onClick={() => select(r.key)}>
          {r.cells.map((cell,i) => <div key={i} title={cell} className={i ? "font-mono text-soft" : ""}>{cell}{!i && <small className="block text-mint">{r.runtime}</small>}</div>)}
        </button>)}
        {!visible.length && <p>{rows.length ? "No matches" : "No " + page.toLowerCase() + " found."}</p>}
      </div>
      <footer role="status">{visible.length} of {rows.length} shown</footer>
    </section>
    <aside className="overflow-auto bg-raised border-l border-edge p-5 wrap-anywhere max-[961px]:border-t">
      {active && <>
        <h2>{active.title}</h2><p className="mx-0 text-mint">{active.runtime}</p>
        <dl className="my-5 grid grid-cols-[96px_1fr] gap-y-3">
          {active.details.map(([name,value],i) => <div className="contents" key={i}>
            <dt className="text-soft">{name}</dt><dd>{value}</dd>
          </div>)}
        </dl>
        <h2 className="pt-4 border-t border-edge">{page === "Images" ? "Used by" : "Attached services"}</h2>
        {active.services.map(s => <div key={s.id} className="py-3 border-b border-line">
          <div className="flex justify-between gap-2">{s.name}
            <span className={s.state === "running" ? "text-mint" : "text-soft"}>{label(s.state)}</span>
          </div>
          {s.info && <code>{s.info}</code>}
        </div>)}
        {!active.services.length && <p className="mx-0">{active.unknown ? "Unknown" : "No references in this snapshot."}</p>}
        {page === "Networks" && <p className="mx-0">Membership reflects the engine snapshot. Traffic observation is unavailable.</p>}
      </>}
    </aside>
  </div>;
}
