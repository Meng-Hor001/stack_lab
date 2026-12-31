import type { ResponseTest } from "./responseTests.ts";
import type { Pair, Reply } from "./requests.ts";
import { secretName } from "./shellWords.ts";

export type Place = { path: string; pointer: string; name: string; parent: string; kind: "string" | "number" | "boolean" | "null" | "array" | "object"; text: string };

const pointerOf = (keys: (string | number)[]) => keys.map(key => "/" + String(key).replaceAll("~", "~0").replaceAll("/", "~1")).join("");
/** data.items[0].id when every name is plain, otherwise /data/a~1b. */
export function pathOf(keys: (string | number)[]) {
  if (!keys.every(key => typeof key === "number" || /^[A-Za-z_][\w-]*$/.test(key))) return pointerOf(keys);
  return keys.map((key, i) => typeof key === "number" ? "[" + key + "]" : (i ? "." : "") + key).join("");
}

/** What each line of text made by prettyJson holds. Lines that only close a list or object hold nothing. */
export function linePlaces(pretty: string): (Place | undefined)[] {
  const open: { list: boolean; keys: (string | number)[]; next: number }[] = [];
  return pretty.split("\n").map(line => {
    const at = open.at(-1), text = line.trim();
    if (/^[}\]],?$/.test(text)) { open.pop(); return; }
    let value = text, keys: (string | number)[] = [];
    if (at?.list) keys = [...at.keys, at.next++];
    else if (at) {
      const name = /^"(?:[^"\\]|\\.)*"/.exec(text)?.[0];
      if (!name) return;
      keys = [...at.keys, JSON.parse(name) as string];
      value = text.slice(name.length).replace(/^:\s*/, "");
    }
    value = value.replace(/,$/, "");
    const kind = value.startsWith('"') ? "string" : value.startsWith("{") ? "object" : value.startsWith("[") ? "array" :
      value === "null" ? "null" : value === "true" || value === "false" ? "boolean" : "number";
    if (value === "{" || value === "[") open.push({ list: value === "[", keys, next: 0 });
    const names = keys.filter(key => typeof key === "string") as string[];
    return { path: pathOf(keys), pointer: pointerOf(keys), name: names.at(-1) ?? "", parent: names.at(-2) ?? "", kind, text: kind === "string" ? JSON.parse(value) as string : value };
  });
}
export const isGroup = (place: Place) => place.kind === "array" || place.kind === "object";
/** Expected values are saved with the request, so a value that may be a secret can only be tested for its type. */
export const isPrivate = (place: Place) => place.pointer.split("/").some(secretName);
export const equalTest = (place: Place): ResponseTest => ({ from: "json", path: place.path, op: "equals", value: place.text });
export const typeTest = (place: Place): ResponseTest => ({ from: "json", path: place.path, op: "type", value: place.kind });
/** A variable name such as customer_id for the value at /customer/id. */
export function variableFor(place: Place) {
  const singular = (name: string) => name.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
  const name = (/^(?:id|name|key|code|type|status)$/i.test(place.name) && place.parent ? singular(place.parent) + "_" : "") + place.name;
  return name.replace(/[^\w.-]+/g, "_").replace(/^[^a-zA-Z_]+/, "") || "value";
}
export const captureOf = (place: Place): Pair => [place.pointer, variableFor(place)];

/** A first set of tests for a response that is known to be right. Values can change between calls, so only their types are tested. */
export function suggestTests(reply: Reply): ResponseTest[] {
  const tests: ResponseTest[] = [{ from: "status", path: "", op: "equals", value: String(reply.status) }];
  if (reply.binary || reply.truncated) return tests;
  let data: unknown;
  try { data = JSON.parse(reply.body); } catch { return tests; }
  const kind = (value: unknown) => value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const add = (keys: (string | number)[], value: unknown) => { if (value !== null) tests.push({ from: "json", path: pathOf(keys), op: "type", value: kind(value) }); };
  if (Array.isArray(data)) {
    add([], data);
    if (data[0] && typeof data[0] === "object" && !Array.isArray(data[0])) for (const [key, value] of Object.entries(data[0]).slice(0, 5)) add([0, key], value);
  } else if (data && typeof data === "object") for (const [key, value] of Object.entries(data).slice(0, 6)) add([key], value);
  else add([], data);
  return tests;
}
export const sameTest = (a: ResponseTest, b: ResponseTest) => a.from === b.from && a.path === b.path && a.op === b.op && a.value === b.value;

export type Table = { name: string; columns: string[]; rows: string[][]; total: number };
/** A list of objects as rows and columns. Looks at the response itself, then at the first list inside it. */
export function tableOf(body: string): Table | undefined {
  let data: unknown;
  // Numbers that JavaScript would round keep their digits as text.
  const exact = body.replace(/"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*/g, part => part.startsWith('"') || String(Number(part)) === part ? part : JSON.stringify(part));
  try { data = JSON.parse(exact); } catch { return; }
  const list = (value: unknown): value is Record<string, unknown>[] => Array.isArray(value) && value.length > 0 && value.every(row => row && typeof row === "object" && !Array.isArray(row));
  let name = "", found: Record<string, unknown>[] | undefined;
  if (list(data)) found = data;
  else if (data && typeof data === "object" && !Array.isArray(data)) {
    const queue: [string, unknown, number][] = [["", data, 0]];
    while (queue.length && !found) {
      const [path, value, depth] = queue.shift()!;
      if (list(value)) { name = path; found = value; }
      else if (value && typeof value === "object" && !Array.isArray(value) && depth < 3)
        for (const [key, inner] of Object.entries(value)) queue.push([path ? path + "." + key : key, inner, depth + 1]);
    }
  }
  if (!found) return;
  const shown = found.slice(0, 500), columns = [...new Set(shown.flatMap(row => Object.keys(row)))].slice(0, 40);
  return { name, columns, total: found.length, rows: shown.map(row => columns.map(column => {
    const value = Object.hasOwn(row, column) ? row[column] : undefined;
    return value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  })) };
}
export function sortRows(rows: string[][], column: number, down: boolean) {
  const number = (text: string) => text.trim() && Number.isFinite(Number(text)) ? Number(text) : undefined;
  return [...rows].sort((a, b) => {
    const [x, y] = [a[column], b[column]];
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    const [m, n] = [number(x), number(y)];
    return (m !== undefined && n !== undefined ? m - n : x.localeCompare(y)) * (down ? -1 : 1);
  });
}
/** CSV for spreadsheets. A cell that a spreadsheet would run as a formula gets a leading quote. */
export const writeCsv = (table: Table, rows = table.rows) => [table.columns, ...rows].map(row => row.map(cell => {
  const safe = /^[=+@\t\r]|^-(?![\d.]+$)/.test(cell) ? "'" + cell : cell;
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}).join(",")).join("\r\n") + "\r\n";
