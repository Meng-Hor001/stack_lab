import { useEffect, useState } from "react";
import { cleanupPlan, cleanupSections, suggested, sum, type CleanupItem, type CleanupKind } from "../domain/cleanup";
import { size, type Page } from "../domain/resources";
import { volumeBackupTime } from "../state/backupHistory";
import { demo, desktop, runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Icon } from "../components/Icon";
import { PageState, ProgressLine } from "../components/PageState";
import type { Notice } from "../components/Toast";
import type { ResourceSnapshot } from "../state/useOverview";
import type { useDiskUsage } from "../state/useDiskUsage";
import type { useInventory } from "../state/useInventory";
import "./DiskCleanup.css";

const kinds: Record<CleanupKind, { title: string; one: string; many: string; icon: "stacks" | "cube" | "volume" | "network"; page: Page }> = {
  images: { title: "Unused images", one: "image", many: "images", icon: "stacks", page: "Images" },
  containers: { title: "Stopped containers", one: "container", many: "containers", icon: "cube", page: "Containers" },
  volumes: { title: "Unused volumes", one: "volume", many: "volumes", icon: "volume", page: "Volumes" },
  networks: { title: "Unused networks", one: "network", many: "networks", icon: "network", page: "Networks" },
};
const amount = (bytes: number | null) => bytes === null ? "Unknown" : size(bytes);
const count = (n: number, kind: CleanupKind) => n + " " + (n === 1 ? kinds[kind].one : kinds[kind].many);

export function DiskCleanup({ state, inventory, disk, navigate, notify }: {
  state: Pick<ReturnType<typeof useInventory>, "rows" | "sources" | "busy" | "stale" | "refresh">;
  inventory?: ResourceSnapshot; disk: ReturnType<typeof useDiskUsage>;
  navigate: (page: Page) => void; notify: (notice: Notice) => void;
}) {
  const { rows, sources, busy, stale, refresh } = state;
  const sections = cleanupSections(inventory?.groups ?? [], rows, sources, disk.usage);
  const items = sections.flatMap(section => section.items);
  // Null until the user changes the suggestion.
  const [picked, pick] = useState<Set<string> | null>(null);
  const [opened, open] = useState<Set<CleanupKind>>(new Set(["images"]));
  const [asking, ask] = useState(false);
  const [working, work] = useState("");
  const [error, fail] = useState("");
  const chosen = picked ?? suggested(sections);
  const selected = items.filter(item => chosen.has(item.key));
  const loading = busy || disk.busy || !!inventory?.refreshing || !!sources.length && !inventory;
  const locked = loading || stale || !!working || !(desktop || demo);
  const freed = sum(selected.map(item => item.bytes));
  const unsure = selected.some(item => item.bytes === null);
  const cache = disk.usage.flatMap(entry => entry.cache ? [entry.cache] : []);
  const cached = cache.length ? { total: sum(cache.map(entry => entry.total)) ?? 0, reclaimable: sum(cache.map(entry => entry.reclaimable)) ?? 0 } : undefined;
  const total = sum([...sections.map(section => section.total), cached?.total]);
  const picks = (kind: CleanupKind) => selected.filter(item => item.kind === kind);
  const parts = [
    { name: "Images kept", tone: "mint", bytes: Math.max(0, (sections[0].total ?? 0) - (sum(picks("images").map(item => item.bytes)) ?? 0)) },
    { name: "Selected for cleanup", tone: "amber", bytes: freed ?? 0 },
    { name: "Volumes", tone: "blue", bytes: Math.max(0, (sections[2].total ?? 0) - (sum(picks("volumes").map(item => item.bytes)) ?? 0)) },
    { name: "Containers", tone: "muted", bytes: Math.max(0, (sections[1].total ?? 0) - (sum(picks("containers").map(item => item.bytes)) ?? 0)) },
    ...(cached ? [{ name: "Build cache", tone: "edge", bytes: cached.total }] : []),
  ];
  const incomplete = inventory?.groups.some(group => group.data.references === null);
  const failed = [...new Set([...inventory?.failed ?? [], ...disk.failed.map(entry => entry.label)])];
  const reasons = [...new Set(disk.failed.map(entry => entry.reason))].join(" ");
  useEffect(() => { if (!selected.length) ask(false); }, [selected.length]);

  function toggle(list: CleanupItem[], on: boolean) {
    const next = new Set(chosen);
    for (const { key } of list) if (on) next.add(key); else next.delete(key);
    pick(next);
  }
  async function check() {
    fail("");
    await refresh();
    await disk.reload();
  }
  const noBackup = picks("volumes").filter(item => item.target?.kind === "delete_volume" && !volumeBackupTime(item.source.server, item.target)).length;
  async function clearCache() {
    if (locked) return;
    fail("");
    work("Clearing the build cache…");
    const before = cached?.reclaimable ?? 0;
    let cleared = false;
    try {
      for (const entry of disk.usage) {
        const source = sources.find(item => item.server === entry.server);
        if (!source || !entry.cache?.reclaimable) continue;
        await runtimeClient(source.engine).resourceAction(source.server, { kind: "clear_build_cache" });
        cleared = true;
      }
    } catch (reason) { const failure = commandError(reason); if (failure.code !== "cancelled") fail(failure.message); }
    work("");
    await disk.reload();
    if (cleared) notify({ title: "Build cache cleared", detail: before ? "Up to " + size(before) + " freed" : undefined });
  }
  async function remove() {
    if (locked || !selected.length) return;
    ask(false);
    fail("");
    let done = 0;
    let problem = "";
    try {
      for (const [source, { containers, targets }] of cleanupPlan(selected)) {
        const client = runtimeClient(source.engine);
        for (const container of containers) {
          work("Deleting " + container.name + "…");
          await client.change(container, "remove");
          done++;
        }
        if (!targets.length) continue;
        work("Deleting " + targets.length + " on " + source.label + "…");
        if (demo) for (const target of targets) { await client.resourceAction(source.server, target); done++; }
        else { await client.deleteResources(source.server, targets); done += targets.length; }
      }
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") problem = failure.message;
    }
    work("");
    pick(null);
    await refresh();
    await disk.reload();
    if (problem) fail((done ? "Deleted " + done + " of " + selected.length + ". " : "") + problem);
    else if (done) notify({ title: "Deleted " + done + " of " + selected.length, detail: done === selected.length && freed ? "About " + size(freed) + " freed" : undefined });
  }

  const place = sources.length === 1 ? sources[0].label : sources.length ? sources.length + " engines" : "";
  return <section className="settings-tool cleanup" aria-label="Disk cleanup" aria-busy={loading || !!working}>
    <ProgressLine active={loading || !!working}/>
    <div className="page-head"><h2>Disk cleanup</h2><small>{place}</small><div className="spacer"/>
      {disk.time && <span className="note">Checked {disk.time}</span>}
      <button className="btn" disabled={loading || !!working} onClick={() => void check()}>Check again</button></div>
    {!sources.length || !inventory ? <PageState icon="trash" busy={false} title={loading ? "Measuring disk use…" : "No connected engines"}
      actions={!loading && <button className="btn" onClick={() => navigate("Engine Center")}>Open Engine Center</button>}>
      {loading ? "Large volumes can take a minute." : "Connect an engine to see what it stores."}</PageState> :
    <div className="cleanup-body">
      <section className="cleanup-total" aria-label="Disk use">
        <p><strong>{amount(total)}</strong> used by Docker{!!selected.length && freed !== null && <>, {size(freed)} of it selected for cleanup</>}</p>
        <div className="cleanup-bar" aria-hidden="true">{parts.map(part => part.bytes > 0 && <i key={part.name} data-tone={part.tone} style={{ flexGrow: part.bytes }}/>)}</div>
        <ul>{parts.map(part => part.bytes > 0 && <li key={part.name} data-tone={part.tone}>{part.name} <b>{size(part.bytes)}</b></li>)}</ul>
      </section>
      {!!failed.length && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/><div><strong>Could not measure {failed.join(", ")}</strong>{reasons || "Check again to retry."} Some sizes may be missing.</div></div>}
      {incomplete && <div className="banner banner-amber" role="alert"><Icon name="info" size={16}/><div><strong>Some items are hidden</strong>StackLab could not confirm which containers use them.</div></div>}
      {error && <div className="banner banner-danger" role="alert"><Icon name="info" size={16}/><div><strong>Cleanup stopped</strong>{error}</div></div>}
      <div className="cleanup-split">
        <div className="cleanup-list" data-several={sources.length > 1}>
          <div className="cleanup-heading"><span>Resource</span><span>Total</span><span>Can be freed</span></div>
          {sections.map(({ kind, items, total, count: all }) => {
            const { title, icon, many } = kinds[kind];
            const on = items.filter(item => chosen.has(item.key)).length;
            const expanded = opened.has(kind) && !!items.length;
            return <section key={kind} className="cleanup-card" aria-label={title}>
              <div className="cleanup-row">
                <input type="checkbox" className="sl-check" aria-label={"Select all " + title.toLowerCase()} disabled={locked || !items.length}
                  checked={!!items.length && on === items.length} ref={node => { if (node) node.indeterminate = on > 0 && on < items.length; }}
                  onChange={event => toggle(items, event.target.checked)}/>
                <button className="cleanup-open" aria-expanded={expanded} disabled={!items.length}
                  onClick={() => open(old => { const next = new Set(old); if (!next.delete(kind)) next.add(kind); return next; })}>
                  <span className="glyph"><Icon name={icon} size={18}/></span>
                  <span><b>{title}</b><small>{items.length ? items.length + " of " + all + " " + many : "Nothing to clean up"}</small></span>
                  {!!items.length && <Icon name="chevron" size={14}/>}
                </button>
                <code>{kind === "networks" ? "–" : amount(total)}</code>
                <code data-tone={on ? "amber" : undefined}>{kind === "networks" ? "–" : amount(sum(items.map(item => item.bytes)))}</code>
              </div>
              {expanded && items.map(item => <label key={item.key} className="cleanup-row cleanup-item">
                <input type="checkbox" className="sl-check" disabled={locked} checked={chosen.has(item.key)} onChange={event => toggle([item], event.target.checked)}/>
                <code title={item.title}>{item.title}</code><small title={item.note}>{item.note}</small>
                <code>{kind === "networks" ? "–" : amount(item.bytes)}</code>
              </label>)}
            </section>;
          })}
          {cached && <section className="cleanup-card" aria-label="Build cache"><div className="cleanup-row">
            <span/><div className="cleanup-open"><span className="glyph"><Icon name="history" size={18}/></span>
              <span><b>Build cache</b><small>Speeds up your next build</small></span>
              <button className="btn small" disabled={locked || !cached.reclaimable} onClick={() => void clearCache()}>Clear</button></div>
            <code>{size(cached.total)}</code><code>{size(cached.reclaimable)}</code></div></section>}
        </div>
        <aside className="cleanup-review" aria-label="Ready to delete">
          <h2>{selected.length ? "Ready to delete" : "Nothing selected"}</h2>
          {!!selected.length && <dl>
            {sections.map(({ kind }) => { const list = picks(kind); return !!list.length && <div key={kind}><dt>{count(list.length, kind)}</dt>
              <dd>{kind === "networks" ? "–" : amount(sum(list.map(item => item.bytes)))}</dd></div>; })}
            <div data-total="true"><dt>Frees</dt><dd>{unsure && freed !== null ? "At least " : ""}{amount(freed)}</dd></div>
          </dl>}
          <p>Running containers keep working. Volumes are never selected for you.</p>
          <button className="btn outline-danger" disabled={locked || !selected.length} onClick={() => ask(true)}>{working || "Review and delete"}</button>
        </aside>
      </div>
    </div>}
    <ConfirmDialog open={asking} danger title={"Delete " + selected.length + (selected.length === 1 ? " item?" : " items?")} confirm="Delete"
      description="This cannot be undone. Images can be downloaded or built again." onClose={() => ask(false)} onConfirm={() => void remove()}>
      {!!picks("volumes").length && <div className="banner banner-danger"><Icon name="info" size={16}/><div><strong>{count(picks("volumes").length, "volumes")} will be erased</strong>{noBackup ? noBackup + (noBackup === 1 ? " has" : " have") + " no backup from the Volumes page. " : ""}Back up any data you still need first.</div></div>}
      {!!picks("containers").length && <div className="banner banner-amber"><Icon name="info" size={16}/><div>Files inside deleted containers are lost. Their volumes stay.</div></div>}
      <ul className="cleanup-names">{selected.map(item => <li key={item.key}><Icon name={kinds[item.kind].icon} size={14}/><code>{item.title}</code>
        <small>{item.kind === "networks" ? "" : amount(item.bytes)}</small></li>)}</ul>
    </ConfirmDialog>
  </section>;
}
