export const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = typeof methods[number];
export type Pair = [string, string];
export type Auth = { kind: "basic" | "bearer" | "key"; name: string; secret: string; origin: string };
export type Draft = {
  id: string; method: Method; url: string; params: Pair[]; headers: Pair[];
  format: "none" | "raw" | "json"; body: string; auth: Auth | null;
};
export type Reply = {
  url: string; status: number; ms: number; headers: Pair[]; body: string;
  truncated: boolean; binary: boolean; bytes: number;
};
export type Entry = { time: string; method: Method; origin: string; status: number };

export function originOf(address: string) {
  try {
    const url = new URL(address);
    if (url.username || url.password || url.hash || !["http:", "https:"].includes(url.protocol)) return "";
    return url.origin;
  } catch { return ""; }
}

export function prepare(draft: Draft): Draft {
  const origin = originOf(draft.url);
  if (!origin || /[\\#\s]/.test(draft.url)) throw Error("Enter an HTTP or HTTPS URL without credentials, fragments or spaces.");
  if (draft.auth && (!draft.auth.secret || draft.auth.origin !== origin))
    throw Error("Review authentication for this origin.");
  if (draft.format === "json") {
    try { JSON.parse(draft.body); } catch { throw Error("Invalid JSON. Check the request body."); }
  }
  function pairs(rows: Pair[]): Pair[] {
    return rows.filter(([k, v]) => k || v).map(([k, v]) => {
      if (!k.trim()) throw Error("Each parameter and header needs a name.");
      return [k.trim(), v];
    });
  }
  return { ...draft, params: pairs(draft.params), headers: pairs(draft.headers),
    body: draft.format === "none" ? "" : draft.body };
}

export function historyEntry(method: Method, result: Reply): Entry {
  return { method, origin: originOf(result.url), status: result.status, time: new Date().toTimeString().slice(0, 8) };
}
