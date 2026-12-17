import { commandError } from "../ipc/errors";
import { useEffect, useMemo, useState } from "react";
import { engineLabel, label, resourceInventory } from "../inventory";
import { entries, type Page, type ResourcePage, type Resources } from "../domain/resources";
import { Header } from "../components/Header";
import { Sidebar } from "../components/Sidebar";

const columns = {
  Images: ["Repository", "Tag", "Image ID", "Size"],
  Networks: ["Name", "Driver", "Scope", "Attached"],
  Volumes: ["Volume / destination", "Type / driver", "Usage", "Attached"],
};
const grid = "grid grid-cols-[33%_24%_21%_22%] items-center px-5 min-w-[570px] w-full border-b border-line *:truncate *:pr-2";

export function ResourceView({ page, navigate }: {
  page: ResourcePage; navigate: (next: Page) => void;
}) {
  const [data, setData] = useState<Resources>();
  const [error, fail] = useState("");
  const [revision, reload] = useState(0);
  useEffect(() => {
    let current = true;
    resourceInventory().then(
      result => { if (current) setData(result); },
      e => { if (current) fail(commandError(e).message); },
    );
    return () => { current = false; };
  }, [revision]);
  const busy = !data && !error;
  return <>
    <Header openCenter={() => navigate("Engine Center")} server={data?.server ?? ""} busy={busy} onRefresh={() => {
      setData(undefined);
      fail("");
      reload(v => v + 1);
    }} />
    <Sidebar page={page} navigate={navigate} />
    <main className="min-w-0 min-h-0 flex flex-col">
      <div className="panel-bar border-b border-line">
        <h1>{page}</h1>
        <code>{engineLabel} · Read-only inventory</code>
      </div>
      {error && <p role="alert" className="text-danger">{error} Use Refresh to retry.</p>}
      {busy && <p role="status">Loading inventory…</p>}
      {data?.references === null && <p role="alert" className="text-danger">
        Attachment scan incomplete. Usage is unknown. Refresh to retry.
      </p>}
      <InventoryTable key={page} page={page} data={data} />
    </main>
  </>;
}

function InventoryTable({ page, data }: { page: ResourcePage; data?: Resources }) {
  const [query, search] = useState("");
  const [selected, select] = useState("");
  const rows = useMemo(() => data ? entries(data, page) : [], [data, page]);
  const visible = rows.filter(r => [r.key, ...r.cells, ...r.services.map(s => s.name)]
    .join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const active = visible.find(r => r.key === selected) ?? visible[0];
  const prompt = "Search " + page.toLowerCase();
  if (!data) return null;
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
          className={grid + " h-10 rounded-none border-x-0 border-t-0 bg-transparent text-left aria-pressed:bg-[#183b3c] aria-pressed:shadow-[inset_2px_0_var(--color-mint)]"}
          onClick={() => select(r.key)}>
          {r.cells.map((cell,i) => <div key={i} title={cell} className={i ? "font-mono text-soft" : ""}>{cell}</div>)}
        </button>)}
        {!visible.length && <p>{rows.length ? "No matches" : "No " + page.toLowerCase() + " found."}</p>}
      </div>
      <footer role="status">{visible.length} of {rows.length} shown</footer>
    </section>
    <aside className="overflow-auto bg-raised border-l border-edge p-5 wrap-anywhere max-[961px]:border-t">
      {active && <>
        <h2>{active.title}</h2>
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
        {!active.services.length && <p className="mx-0">{data.references === null ? "Unknown" : "No references in this snapshot."}</p>}
        {page === "Networks" && <p className="mx-0">Membership reflects the engine snapshot. Traffic observation is unavailable.</p>}
      </>}
    </aside>
  </div>;
}
