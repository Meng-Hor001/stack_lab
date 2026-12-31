import type { Environment } from "./apiLibrary.ts";

export type DataRow = Record<string, string>;
export const roundLimit = 100, requestLimit = 500;

function csv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += c; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (quoted) throw Error("A quote in the CSV file is not closed.");
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(cells => cells.some(Boolean));
}

/** Reads a CSV file with a header row, or a JSON list of objects. Each row is one round. */
export function readRunData(text: string): DataRow[] {
  const data = text.replace(/^\uFEFF/, "").trim();
  if (!data) throw Error("The file is empty.");
  let rows: DataRow[];
  if (data.startsWith("[") || data.startsWith("{")) {
    let list: unknown;
    try { list = JSON.parse(data); } catch { throw Error("The JSON file is not valid."); }
    if (!Array.isArray(list) || !list.every(row => row && typeof row === "object" && !Array.isArray(row))) throw Error("Use a JSON list of objects, such as [{\"id\": 1}].");
    rows = list.map(row => Object.fromEntries(Object.entries(row as object).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)])));
  } else {
    const [head, ...body] = csv(data);
    const names = head.map(name => name.trim());
    if (new Set(names).size !== names.length) throw Error("Two columns have the same name.");
    const odd = body.findIndex(cells => cells.length !== names.length);
    if (odd >= 0) throw Error("Row " + (odd + 1) + " has " + body[odd].length + " values, but there are " + names.length + " columns.");
    rows = body.map(cells => Object.fromEntries(names.map((name, i) => [name, cells[i]])));
  }
  if (!rows.length) throw Error("The file has no rows.");
  if (rows.length > roundLimit) throw Error("Use up to " + roundLimit + " rows. This file has " + rows.length + ".");
  const bad = rows.flatMap(row => Object.keys(row)).find(name => !/^[a-zA-Z_][\w.-]*$/.test(name));
  if (bad !== undefined) throw Error("Start column names with a letter, and use only letters, numbers, dots, dashes and underscores. Check \"" + bad.slice(0, 40) + "\".");
  return rows;
}

/** The environment of one round. Values from the file replace variables with the same name and are never saved. */
export function roundEnvironment(env: Environment | undefined, row?: DataRow): Environment | undefined {
  if (!row) return env;
  return { id: env?.id ?? "data", name: env?.name ?? "Data file", variables: [...env?.variables.filter(v => !Object.hasOwn(row, v.key)) ?? [],
    ...Object.entries(row).map(([key, value]) => ({ key, value, secret: false }))] };
}
