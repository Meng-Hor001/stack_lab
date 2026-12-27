import { useEffect, useState } from "react";
import type { PaletteCommand } from "../components/CommandPalette";
import type { Saved } from "../domain/apiLibrary";
import { resourceRows, type Page, type ResourceGroup, type ResourcePage } from "../domain/resources";
import { rowKey } from "../domain/runtimes";
import { desktop, demo, label, type Container } from "../inventory";
import { settingsPages, type SettingsPage } from "../screens/Settings";
import { savedRequests } from "./useApiLibrary";

const icons = { Overview: "overview", Monitoring: "activity", Logs: "logs", Containers: "cube", Images: "stacks", Volumes: "volume", Networks: "network",
  "API client": "api", "Disk cleanup": "trash", "Backup Center": "folder", "Engine Center": "server", Settings: "settings" } as const;

type Actions = {
  navigate: (page: Page) => void;
  act: (key: string, action?: "start" | "stop" | "restart") => void;
  create: () => void;
  logs: (keys: string[]) => void;
  resource: (page: ResourcePage, key: string) => void;
  request: (saved: Saved) => void;
  settings: (page: SettingsPage) => void;
};

/** Builds the command list while the palette is open. */
export function usePalette(open: boolean, workspace: string | undefined, rows: Container[], groups: ResourceGroup[], ready: boolean, actions: Actions): PaletteCommand[] {
  const [requests, load] = useState<Saved[]>([]);
  useEffect(() => {
    if (!open || !workspace) return;
    let live = true;
    savedRequests(workspace).then(found => { if (live) load(found); }, () => { if (live) load([]); });
    return () => { live = false; };
  }, [open, workspace]);
  if (!open) return [];
  const list: PaletteCommand[] = [];
  const add = (group: PaletteCommand["group"], icon: PaletteCommand["icon"], id: string, label: string, detail: string | undefined, run: () => void, terms?: string) =>
    list.push({ group, icon, id: group + id, label, detail, run, terms });
  if (ready) add("Actions", "plus", "create", "Create container", "From a local or downloaded image", actions.create, "new run docker");
  add("Actions", "trash", "clean", "Free disk space", "Find unused images and volumes", () => actions.navigate("Disk cleanup"), "prune cleanup delete remove");
  const projects = new Map<string, Container[]>();
  for (const row of rows) if (row.compose_project) {
    const key = JSON.stringify([row.runtime?.engine, row.runtime?.server, row.compose_project]);
    projects.set(key, [...projects.get(key) ?? [], row]);
  }
  for (const [key, members] of projects) add("Actions", "logs", "logs" + key, "Follow logs of " + members[0].compose_project, members.length + (members.length === 1 ? " service" : " services"), () => actions.logs(members.map(rowKey)), "compose project");
  for (const row of ready ? rows : []) {
    const key = rowKey(row);
    if (row.state === "running") {
      add("Actions", "refresh", "restart" + key, "Restart " + row.name, row.image, () => actions.act(key, "restart"));
      add("Actions", "stop", "stop" + key, "Stop " + row.name, row.image, () => actions.act(key, "stop"));
    } else if (["exited", "created"].includes(row.state)) add("Actions", "start", "start" + key, "Start " + row.name, row.image, () => actions.act(key, "start"));
    add("Actions", "logs", "logs" + key, "Follow logs of " + row.name, row.image, () => actions.logs([key]));
  }
  for (const saved of requests) add("Actions", "api", "request" + saved.id, "Open " + saved.name, saved.method + " " + saved.url, () => actions.request(saved), "api request send");
  for (const [page, icon] of Object.entries(icons) as [Page, PaletteCommand["icon"]][])
    if (page !== "Backup Center" || desktop) add("Go to", icon, page, page, "Page", () => actions.navigate(page));
  for (const row of rows) add("Go to", "cube", rowKey(row), row.name, "Container, " + (row.diagnosis?.short ?? label(row.state).toLowerCase()), () => actions.act(rowKey(row)), row.image + " " + (row.compose_project ?? ""));
  for (const [page, icon, noun] of [["Images", "stacks", "Image"], ["Volumes", "volume", "Volume"], ["Networks", "network", "Network"]] as const)
    for (const row of resourceRows(groups, page)) add("Go to", icon, row.key, row.title, noun + (page === "Images" ? ", " + row.cells[3] : ""), () => actions.resource(page, row.key));
  for (const [key, name, icon, terms] of settingsPages) for (const term of terms)
    add("Go to", icon, "settings" + key + term, term, "Settings, " + name, () => actions.settings(key), demo ? "preferences demo" : "preferences");
  return list;
}
