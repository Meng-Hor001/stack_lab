export type JsonProblem = { offset: number; message: string; /** A change that repairs it without guessing a value. */ fix?: { start: number; end: number; insert: string } };

const literal = /(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)(?![\w.+-])/y;
const single = /'(?:[^'\\\n]|\\.)*'/y;
const word = /[A-Za-z_$][\w$-]*/y;
const constants: Record<string, string> = { True: "true", TRUE: "true", False: "false", FALSE: "false", None: "null", NULL: "null", Null: "null" };
const read = (rule: RegExp, text: string, at: number) => { rule.lastIndex = at; return rule.exec(text)?.[0]; };
const doubled = (text: string) => '"' + text.slice(1, -1).replace(/\\.|"/g, part => part === "\\'" ? "'" : part === '"' ? '\\"' : part) + '"';

/** The first thing wrong with a JSON text, in plain words. Browsers word this differently, and some give no position. */
export function jsonProblem(text: string): JsonProblem | undefined {
  const open: string[] = [];
  let want: "value" | "key" | "colon" | "next" = "value", fresh = false, comma = 0, end = 0, i = 0;
  const extra = (): JsonProblem => ({ offset: comma, message: "Remove the extra comma", fix: { start: comma, end: comma + 1, insert: "" } });
  for (;;) {
    while (i < text.length && " \t\n\r".includes(text[i])) i++;
    const c = text[i];
    if (c === undefined) {
      if (want === "next") {
        const close = open.at(-1) === "{" ? "}" : "]";
        return open.length ? { offset: end, message: "Add " + close + " to close this", fix: { start: end, end, insert: close } } : undefined;
      }
      return { offset: text.length, message: want === "colon" ? "Add a colon and a value" : open.length ? "Finish this " + (open.at(-1) === "{" ? "object" : "list") : "Add a value" };
    }
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      const line = text[i + 1] === "/", stop = text.indexOf(line ? "\n" : "*/", i + 2);
      return { offset: i, message: "JSON cannot have comments", fix: { start: i, end: stop < 0 ? text.length : line ? stop : stop + 2, insert: "" } };
    }
    if (want === "colon") {
      if (c !== ":") return { offset: i, message: "Add a colon after the name" };
      want = "value"; fresh = false; i++;
      continue;
    }
    if (want === "next") {
      if (!open.length) return { offset: i, message: "Remove the text after the end" };
      const object = open.at(-1) === "{";
      if (c === ",") { comma = i++; fresh = false; want = object ? "key" : "value"; }
      else if (c === (object ? "}" : "]")) { open.pop(); end = ++i; }
      else if (c === "}" || c === "]") return { offset: i, message: "Use " + (object ? "}" : "]") + " here, not " + c };
      else return { offset: i, message: "Add a comma before this", fix: { start: end, end, insert: "," } };
      continue;
    }
    if (want === "key" && c === "}" || want === "value" && c === "]" && open.at(-1) === "[") {
      if (!fresh) return extra();
      open.pop(); end = ++i; want = "next";
      continue;
    }
    if (c === '"') {
      const start = i++;
      for (;; i++) {
        if (i >= text.length || text[i] === "\n") return { offset: start, message: 'Close this text with "' };
        if (text[i] === '"') break;
        if (text[i] < " ") return { offset: i, message: text[i] === "\t" ? "Write a tab inside text as \\t" : "Remove this hidden character", ...(text[i] === "\t" ? { fix: { start: i, end: i + 1, insert: "\\t" } } : {}) };
        if (text[i] === "\\") {
          if (!/^\\(?:["\\/bfnrt]|u[\da-fA-F]{4})/.test(text.slice(i, i + 6))) return { offset: i, message: "Write a backslash as \\\\" };
          i++;
        }
      }
      end = ++i;
      want = want === "key" ? "colon" : "next";
      continue;
    }
    const quoted = c === "'" ? read(single, text, i) : undefined;
    if (c === "'") return { offset: i, message: "Use double quotes", ...(quoted ? { fix: { start: i, end: i + quoted.length, insert: doubled(quoted) } } : {}) };
    const name = read(word, text, i);
    if (want === "key") return { offset: i, message: c === "," ? "Remove the extra comma" : "Put names in double quotes",
      ...(c === "," ? { fix: { start: i, end: i + 1, insert: "" } } : name ? { fix: { start: i, end: i + name.length, insert: '"' + name + '"' } } : {}) };
    if (c === "{" || c === "[") { open.push(c); want = c === "{" ? "key" : "value"; fresh = true; i++; continue; }
    const plain = read(literal, text, i);
    if (plain) { end = i += plain.length; want = "next"; continue; }
    if (name && Object.hasOwn(constants, name)) return { offset: i, message: "Write " + constants[name] + " in small letters", fix: { start: i, end: i + name.length, insert: constants[name] } };
    if (",}]:".includes(c)) return { offset: i, message: c === ":" ? "Remove the extra colon" : "Add a value before " + (c === "," ? "the comma" : c) };
    return { offset: i, message: /[\d.+-]/.test(c) ? "Check this number" : "Put text in double quotes" };
  }
}
