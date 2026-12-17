export type Item = { id: string; name: string };
export type Pin = [string, string];
export type Snapshot = { active: string; items: Item[]; pins: Pin[] };
export type Action =
  | { kind: "list" | "backup" | "restore" }
  | { kind: "create"; name: string }
  | { kind: "rename"; id: string; name: string }
  | { kind: "select" | "delete"; id: string }
  | { kind: "pin"; id: string; scope: string; container: string; enabled: boolean };

export function pinnedIds(data: Snapshot | undefined, scope: string) {
  return new Set(data?.pins.filter(([s]) => s === scope).map(([, id]) => id));
}
