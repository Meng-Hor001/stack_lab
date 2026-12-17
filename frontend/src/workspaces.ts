export type Item = { id: string; name: string };
type Pin = [string, string];
export type Snapshot = { active: string; items: Item[]; pins: Pin[] };
export type Action =
  | { kind: "list" }
  | { kind: "create"; name: string }
  | { kind: "rename"; id: string; name: string }
  | { kind: "select" | "delete"; id: string }
  | { kind: "pin"; id: string; scope: string; container: string; enabled: boolean };

// The browser preview never invokes desktop storage.
export function previewStore() {
  let active = "development";
  let items = [{ id: active, name: "Development" }];
  const refs = new Map<string, Pin[]>();
  let counter = 0;
  return (action: Action): Snapshot => {
    if ("id" in action && !items.some(w => w.id === action.id))
      throw Error("Workspace no longer exists.");
    if (action.kind === "create" || action.kind === "rename") {
      const name = action.name.trim();
      if (!name || [...name].length > 64 || /[\x00-\x1f\x7f]/.test(name))
        throw Error("Enter a workspace name of 1 to 64 characters.");
      if (items.some(w => (action.kind === "create" || w.id !== action.id)
        && w.name.toLowerCase() === name.toLowerCase()))
        throw Error("A workspace with this name already exists.");
      if (action.kind === "create") {
        active = String(++counter);
        items = [...items, { id: active, name }];
      } else items = items.map(w => w.id === action.id ? { ...w, name } : w);
    } else if (action.kind === "select") active = action.id;
    else if (action.kind === "delete") {
      if (items.length === 1) throw Error("Keep at least one workspace.");
      items = items.filter(w => w.id !== action.id);
      refs.delete(action.id);
      if (active === action.id) active = items[0].id;
    } else if (action.kind === "pin") {
      if (active !== action.id) throw Error("Workspace changed.");
      const pins = (refs.get(active) ?? []).filter(([s, id]) =>
        s !== action.scope || id !== action.container);
      if (action.enabled) pins.push([action.scope, action.container]);
      refs.set(active, pins);
    }
    return { items, active, pins: refs.get(active) ?? [] };
  };
}

export function pinnedIds(data: Snapshot | undefined, scope: string) {
  return new Set(data?.pins.filter(([s]) => s === scope).map(([, id]) => id));
}
