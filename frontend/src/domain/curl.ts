import type { Template } from "./apiLibrary.ts";
import { secretHeader, methods, originOf, type Auth, type Draft, type FileField, type Method, type Pair } from "./requests.ts";
import { fileName } from "./postman.ts";
import { shellWords } from "./shellWords.ts";

export type Pasted = { template: Template; auth: Auth | null; notes: string[] };

const aliases: Record<string, string> = { X: "request", H: "header", d: "data", u: "user", A: "user-agent", e: "referer", b: "cookie", F: "form",
  G: "get", I: "head", o: "output", m: "max-time", x: "proxy", k: "insecure", L: "location", s: "silent", S: "show-error", v: "verbose",
  i: "include", f: "fail", N: "no-buffer", g: "globoff", O: "remote-name", w: "write-out", T: "upload-file", c: "cookie-jar", E: "cert", K: "config", r: "range" };
const valued = new Set(["request", "header", "url", "data", "data-raw", "data-binary", "data-ascii", "data-urlencode", "json", "user",
  "user-agent", "referer", "cookie", "oauth2-bearer", "output", "max-time", "connect-timeout", "write-out", "retry", "retry-delay", "cookie-jar", "form", "form-string"]);
const ignored = new Set(["silent", "show-error", "verbose", "include", "fail", "fail-with-body", "no-buffer", "globoff", "compressed", "remote-name",
  "http1.1", "http2", "output", "write-out", "retry", "retry-delay", "progress-bar", "no-progress-meter"]);
const keyHeader = /^(x-api-key|api-key|apikey|x-auth-token|x-access-token)$/i;

const form = (text: string) => [...new URLSearchParams(text)] as Pair[];

/** Browsers on Windows also copy commands for Command Prompt, which puts ^ before special characters. */
function fromCommandPrompt(source: string) {
  if (!/\^"/.test(source)) return source;
  return source.replace(/\^\r?\n(\r?\n)?|\^([^\r\n])|([$`])/g, (_, line = "", escaped, plain) => {
    const text = escaped ?? plain ?? line;
    return /^[$`]$/.test(text) ? "\\" + text : text;
  });
}

/** Reads one pasted curl command. It is never run, and files it names are never opened. `resolve` finds the origin of a URL with variables. */
export function readCurl(source: string, resolve = originOf): Pasted {
  const words = shellWords(fromCommandPrompt(source.trim().replace(/^(?:[$#]|PS [^>\n]*>|[A-Za-z]:\\[^>\n]*>)\s*/, ""))).map(word => word.text);
  if (!/^(.*[\\/])?curl(\.exe)?$/i.test(words[0] ?? "")) throw Error("Paste a command that starts with curl.");
  const notes = new Set<string>(), headers: Pair[] = [], data: string[] = [], fields: Pair[] = [], files: FileField[] = [];
  let url = "", method = "", user: string | undefined, bearer = "", get = false, head = false, json = false;

  function option(name: string, value: string) {
    if (name === "request") method = value.toUpperCase();
    else if (name === "url") address(value);
    else if (name === "header") {
      const [, key, text] = /^([^:;]+)[:;]\s*(.*)$/s.exec(value) ?? [];
      if (!key) throw Error("A header needs a name and a value.");
      headers.push([key.trim(), text]);
    } else if (name === "user") user = value;
    else if (name === "oauth2-bearer") bearer = value;
    else if (name === "user-agent") headers.push(["User-Agent", value]);
    else if (name === "referer") headers.push(["Referer", value]);
    else if (name === "cookie") notes.add("Cookies were left out");
    else if (name === "json" || name.startsWith("data")) {
      if (value.startsWith("@") && name !== "data-raw" || name === "data-urlencode" && /^[^=]*@/.test(value))
        throw Error("This command reads a file. Paste the file's contents into the body instead.");
      if (name === "json") json = true;
      if (name === "data-urlencode") {
        const i = value.indexOf("=");
        value = i < 0 ? encodeURIComponent(value) : (i ? value.slice(0, i) + "=" : "") + encodeURIComponent(value.slice(i + 1));
      }
      data.push(value);
    } else if (name === "get") get = true;
    else if (name === "head") head = true;
    else if (name === "insecure") notes.add("Certificates are always checked");
    else if (name === "location") notes.add("Settings decides whether redirects are followed");
    else if (["max-time", "connect-timeout"].includes(name)) notes.add("StackLab uses its own time limits");
    else if (name === "form" || name === "form-string") {
      const i = value.indexOf("="), key = value.slice(0, i), rest = value.slice(i + 1);
      if (i < 1) throw Error("A form field needs a name and a value.");
      if (name === "form" && rest.startsWith("<")) throw Error("This command reads a field from a file. Paste the text instead.");
      if (name === "form" && rest.startsWith("@")) {
        const path = /^@"((?:[^"\\]|\\.)*)"/.exec(rest)?.[1].replace(/\\(.)/g, "$1") ?? rest.slice(1).split(";")[0];
        files.push({ field: key, name: fileName(path) });
        notes.add("Choose the files again in Body. StackLab does not open files named in a command");
      } else fields.push([key, name === "form" ? rest.replace(/;type=[^;]*$/, "").replace(/^"(.*)"$/s, "$1") : rest]);
    }
    else if (!ignored.has(name)) throw Error("StackLab does not support --" + name + ".");
  }
  function address(value: string) {
    if (url) throw Error("Paste a command with one URL.");
    url = value;
  }
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    if (word.startsWith("--") && word.length > 2) {
      const name = word.slice(2);
      if (valued.has(name) && i + 1 >= words.length) throw Error("--" + name + " needs a value.");
      option(name, valued.has(name) ? words[++i] : "");
    } else if (word.startsWith("-") && word.length > 1) {
      for (let j = 1; j < word.length; j++) {
        const name = aliases[word[j]];
        if (!name) throw Error("StackLab does not support -" + word[j] + ".");
        if (!valued.has(name)) { option(name, ""); continue; }
        const rest = word.slice(j + 1);
        if (!rest && i + 1 >= words.length) throw Error("-" + word[j] + " needs a value.");
        option(name, rest || words[++i]);
        break;
      }
    } else address(word);
  }
  if (!url) throw Error("The command has no URL.");
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(url) && !url.startsWith("{{")) url = "http://" + url;
  url = url.replace(/#.*$/s, "");
  const inside = /^([a-z]+:\/\/)([^/?#]*)@/i.exec(url);
  if (inside) {
    url = inside[1] + url.slice(inside[0].length);
    try { user ??= decodeURIComponent(inside[2]); } catch { user ??= inside[2]; }
  }
  let body = data.join(json ? "" : "&");
  if (get && body) { url += (url.includes("?") ? "&" : "?") + body; body = ""; }
  const uploads = fields.length > 0 || files.length > 0;
  if (uploads && data.length) throw Error("This command mixes --data and --form. Keep one of them.");
  const sends = data.length > 0 && !get;
  const verb = (method || (head ? "HEAD" : sends || uploads ? "POST" : "GET")) as Method;
  if (!methods.includes(verb)) throw Error("StackLab does not support the " + verb.slice(0, 20) + " method.");
  const origin = resolve(url);
  if (!origin && !url.includes("{{")) throw Error("Use an HTTP or HTTPS URL.");

  let auth: Auth | null = null;
  const basic = (text: string): Auth => {
    const i = text.indexOf(":");
    return { kind: "basic", name: i < 0 ? text : text.slice(0, i), secret: i < 0 ? "" : text.slice(i + 1), origin };
  };
  if (user !== undefined) auth = basic(user);
  else if (bearer) auth = { kind: "bearer", name: "", secret: bearer, origin };
  const kept: Pair[] = [];
  for (const [key, value] of headers) {
    const [, scheme, token] = /^(\S+)\s+(.+)$/s.exec(value) ?? [];
    if (/^authorization$/i.test(key)) {
      if (!auth && /^bearer$/i.test(scheme ?? "")) auth = { kind: "bearer", name: "", secret: token, origin };
      else if (!auth && /^basic$/i.test(scheme ?? "")) {
        try { auth = basic(atob(token)); } catch { notes.add("An unreadable Authorization header was left out"); }
      } else notes.add("An Authorization header was left out. Set it in Auth");
    } else if (keyHeader.test(key)) {
      if (!auth) auth = { kind: "key", name: key, secret: value, origin };
      else notes.add("The " + key + " header was left out");
    } else if (/^(cookie|proxy-authorization)$/i.test(key)) notes.add(/^cookie$/i.test(key) ? "Cookies were left out" : "A proxy credential was left out");
    else if (/^(host|content-length|connection|accept-encoding|transfer-encoding)$/i.test(key)) notes.add("StackLab sets the " + key + " header itself");
    else kept.push([key, value]);
  }
  const type = kept.find(([key]) => /^content-type$/i.test(key))?.[1].split(";")[0].trim().toLowerCase();
  const isJson = () => { try { JSON.parse(body); return true; } catch { return false; } };
  const template: Template = { method: verb, url, params: [], headers: kept, format: "none", body: "" };
  if (uploads) {
    template.format = "multipart";
    template.form = fields;
    template.files = files;
    template.headers = kept.filter(([key]) => !/^content-type$/i.test(key));
  } else if (sends) {
    if (json || type === "application/json" || !type && /^\s*[[{]/.test(body) && isJson()) {
      template.format = isJson() ? "json" : "raw";
      template.body = body;
      if (template.format === "json") template.headers = kept.filter(([key, value]) => !(/^content-type$/i.test(key) && value.trim().toLowerCase() === "application/json"));
      else if (!type) template.headers = [...kept, ["Content-Type", "application/json"]];
    } else if ((!type || type === "application/x-www-form-urlencoded") && body.includes("=")) {
      template.format = "form";
      template.form = form(body);
      template.headers = kept.filter(([key]) => !/^content-type$/i.test(key));
    } else {
      template.format = "raw";
      template.body = body;
      if (!type) template.headers = [...kept, ["Content-Type", "application/x-www-form-urlencoded"]];
    }
  }
  if (auth && !origin) { auth = null; notes.add("Set the credential in Auth once the address is known"); }
  return { template, auth, notes: [...notes] };
}

export const languages = ["cURL", "JavaScript", "Python"] as const;
export type Language = typeof languages[number];

/** Writes a resolved request as code. Credentials become placeholders and are never included. */
export function writeCode(language: Language, draft: Draft) {
  const url = new URL(draft.url);
  for (const [key, value] of draft.params) url.searchParams.append(key, value);
  const headers = draft.headers.map(([key, value]): Pair => [key, secretHeader.test(key) ? "YOUR_VALUE" : value]);
  if (draft.format === "json" && !headers.some(([key]) => /^content-type$/i.test(key))) headers.push(["Content-Type", "application/json"]);
  const { auth, method, body, form: fields = [], files = [] } = draft, upload = draft.format === "multipart";
  if (auth?.kind === "bearer") headers.push(["Authorization", "Bearer YOUR_TOKEN"]);
  if (auth?.kind === "key") headers.push([auth.name, "YOUR_KEY"]);
  if (auth?.kind === "basic") headers.push(["Authorization", "Basic YOUR_BASE64_LOGIN"]);
  if (language === "cURL") {
    const quote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'";
    return ["curl " + (method === "HEAD" ? "--head " : method === "GET" && !body ? "" : "-X " + method + " ") + quote(url.href),
      ...headers.map(([key, value]) => "-H " + quote(key + ": " + value)), ...(body ? ["--data-raw " + quote(body)] : []),
      ...fields.map(([key, value]) => "--form-string " + quote(key + "=" + value)), ...files.map(file => "-F " + quote(file.field + "=@\"" + file.name.replace(/[\\"]/g, "\\$&") + "\""))].join(" \\\n  ");
  }
  const text = (value: string) => JSON.stringify(value);
  const table = headers.map(([key, value]) => "    " + text(key) + ": " + text(value) + ",").join("\n");
  if (language === "JavaScript") return (upload ? "// Set each file to a File, such as input.files[0].\nconst form = new FormData();\n" + [...fields.map(([key, value]) => "form.append(" + text(key) + ", " + text(value) + ");\n"),
    ...files.map((file, i) => "form.append(" + text(file.field) + ", file" + (i + 1) + ", " + text(file.name) + ");\n")].join("") + "\n" : "") + "const response = await fetch(" + text(url.href) + ", {\n  method: " + text(method) + ",\n" +
    (headers.length ? "  headers: {\n" + table + "\n  },\n" : "") + (upload ? "  body: form,\n" : body ? "  body: " + text(body) + ",\n" : "") + "});\nconsole.log(response.status, await response.text());";
  // Python reads a JSON string, but not the surrogate pairs it uses for some characters. Those stay unescaped here.
  return "import requests\n\nresponse = requests.request(\n    " + text(method) + ",\n    " + text(url.href) + ",\n" +
    (headers.length ? "    headers={\n" + table.replace(/^/gm, "    ") + "\n    },\n" : "") + (upload ? "    files=[\n" + [...fields.map(([key, value]) => "        (" + text(key) + ", (None, " + text(value) + ")),\n"),
      ...files.map(file => "        (" + text(file.field) + ", open(" + text(file.name) + ", \"rb\")),\n")].join("") + "    ],\n" : body ? "    data=" + text(body) + ".encode(),\n" : "") +
    "    timeout=30,\n)\nprint(response.status_code, response.text)";
}
