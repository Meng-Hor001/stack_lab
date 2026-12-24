import { advancedOptions, type Draft, type Limits, type Mapping } from "./containers.ts";
import { secretName, shellWords, type Word } from "./shellWords.ts";

export type RunPlan = {
  draft: Draft;
  /** Differences from what Docker would do. Shown before anything is created. */
  notes: string[];
  secrets: number;
};

const aliases: Record<string, string> = {
  p: "publish", v: "volume", e: "env", l: "label", w: "workdir", m: "memory",
  d: "detach", i: "interactive", t: "tty",
};
const switches = new Set(["detach", "interactive", "tty", "rm"]);
const values = new Set(["name", "publish", "volume", "env", "label", "workdir", "entrypoint", "restart", "memory",
  "memory-swap", "cpus", "cpuset-cpus", "pids-limit", "pull"]);

function megabytes(text: string, flag: string) {
  const match = /^(\d+(?:\.\d+)?)([bkmg]?)b?$/i.exec(text);
  const size = match && Number(match[1]) * ({ "": 1 / 1048576, b: 1 / 1048576, k: 1 / 1024, m: 1, g: 1024 }[match[2].toLowerCase()] ?? NaN);
  if (!size || !Number.isInteger(size) || size < 1) throw Error("Use a whole number of MiB for " + flag + ", such as 512m.");
  return size;
}

function port(text: string, notes: string[]): Mapping {
  const [address, protocol = "tcp", ...extra] = text.split("/");
  const parts = address.replace(/^\[[^\]]*\]:/, "ipv6:").split(":");
  if (extra.length || !["tcp", "udp"].includes(protocol) || parts.length > 3) throw Error("Check the port " + text + ".");
  if (parts.length === 1) throw Error("Add a host port to -p " + text + ", such as " + text + ":" + text + ".");
  const [host, target] = parts.slice(-2).map(value => /^\d{1,5}$/.test(value) ? Number(value) : 0);
  if (![host, target].every(n => n > 0 && n <= 65535)) throw Error("StackLab needs one host port and one container port. Check " + text + ".");
  const ip = parts.length === 3 ? parts[0] : "";
  if (ip !== "127.0.0.1") {
    const note = "Ports open on this computer only (127.0.0.1), not on your network";
    if (!notes.includes(note)) notes.push(note);
  }
  return { host, target, protocol };
}

type Parsed = { options: { flag: string; value: string; word: Word }[]; image?: Word; command: string[] };

function parse(source: string): Parsed {
  const words = shellWords(source.trim() ? source : "");
  let at = 0;
  if (words[at]?.text === "sudo") at++;
  if (!["docker", "podman"].includes(words[at]?.text)) throw Error("Start with docker run.");
  at++;
  if (words[at]?.text === "container") at++;
  if (!["run", "create"].includes(words[at]?.text)) throw Error("Start with docker run.");
  at++;
  const options: Parsed["options"] = [];
  for (; at < words.length; at++) {
    const word = words[at], { text } = word;
    if (text === "--") { at++; break; }
    if (!text.startsWith("-") || text === "-") break;
    const take = (flag: string, shown: string, inline?: string) => {
      if (inline !== undefined) return options.push({ flag, value: inline, word });
      const next = words[++at];
      if (!next) throw Error("Add a value after " + shown + ".");
      options.push({ flag, value: next.text, word: next });
    };
    if (text.startsWith("--")) {
      const cut = text.indexOf("=");
      const name = text.slice(2, cut < 0 ? undefined : cut), inline = cut < 0 ? undefined : text.slice(cut + 1);
      if (switches.has(name)) { if (inline !== "false") options.push({ flag: name, value: "", word }); }
      else if (values.has(name)) take(name, "--" + name, inline);
      else throw Error("StackLab cannot apply --" + name + " yet. Remove it, or run this command in a terminal.");
    } else for (let i = 1; i < text.length; i++) {
      const flag = aliases[text[i]];
      if (!flag) throw Error("StackLab cannot apply -" + text[i] + " yet. Remove it, or run this command in a terminal.");
      if (switches.has(flag)) { options.push({ flag, value: "", word }); continue; }
      const rest = text.slice(i + 1).replace(/^=/, "");
      take(flag, "-" + text[i], rest || undefined);
      break;
    }
  }
  return { options, image: words[at], command: words.slice(at + 1).map(word => word.text) };
}

/** The local tag for a reference. Podman lists Docker Hub images with their full address and Docker without it. */
export const localImage = (images: string[], reference: string) =>
  [reference, "docker.io/library/" + reference, "docker.io/" + reference, "localhost/" + reference,
    reference.replace(/^docker\.io\/(library\/)?/, "")].find(name => images.includes(name));

/** The full address to download from. An engine can refuse a short name that has no registry. */
export function downloadName(reference: string) {
  const parts = reference.split("/");
  const full = parts.length > 1 && /[.:]|^localhost$/.test(parts[0]) ? reference : "docker.io/" + (parts.length > 1 ? "" : "library/") + reference;
  return /[:@]/.test(full.split("/").pop()!) ? full : full + ":latest";
}

/** A free container name taken from the image, such as redis-2. */
export function nameFor(image: string, taken: string[] = []) {
  const base = image.split("@")[0].split("/").pop()!.split(":")[0].replace(/[^\w.-]/g, "-");
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = base + "-" + n;
  return name;
}

/** Reads a docker run command. Anything StackLab cannot reproduce is an error, never a silent change.
 *  `taken` holds names in use, so a container without --name gets a free one, like Docker does. */
export function readRun(source: string, taken: string[] = []): RunPlan {
  const { options, image, command } = parse(source);
  if (!image) throw Error("Add an image at the end of the command.");
  if (!/^[a-z0-9][\w./:@-]{0,254}$/i.test(image.text)) throw Error("Check the image name " + image.text + ".");
  const notes: string[] = [];
  const environment: string[] = [], volumes: string[] = [], labels: string[] = [];
  const binds: NonNullable<Draft["binds"]> = [], ports: Mapping[] = [], limits: Limits = {};
  let name = "", workdir: string | undefined, entrypoint: string | undefined;
  for (const { flag, value } of options) {
    if (flag === "name") name = value;
    else if (flag === "publish") ports.push(port(value, notes));
    else if (flag === "env") {
      if (!value.includes("=")) throw Error("Add a value for " + value + ". StackLab does not read variables from your shell.");
      if (/[\r\n]/.test(value)) throw Error("Variables cannot contain line breaks.");
      environment.push(value);
    } else if (flag === "label") labels.push(value.includes("=") ? value : value + "=");
    else if (flag === "volume") {
      if (/^[A-Za-z0-9][\w.-]+:\//.test(value)) { volumes.push(value.replace(/:rw$/, "")); continue; }
      const [, from, destination, mode = "rw"] = /^((?:[A-Za-z]:[\\/])?[^:]+):(\/[^:]*)(?::(ro|rw))?$/.exec(value) ?? [];
      if (!from || !(from.startsWith("/") || /^[A-Za-z]:[\\/]/.test(from)))
        throw Error("Use a full folder path or a volume name in -v " + value + ".");
      binds.push({ name: from, destination, readonly: mode === "ro" });
    } else if (flag === "workdir") workdir = value;
    else if (flag === "entrypoint") entrypoint = value;
    else if (flag === "restart") {
      if (!/^(?:no|always|unless-stopped|on-failure(?::\d+)?)$/.test(value)) throw Error("Check the restart policy " + value + ".");
      limits.restart = value;
    } else if (flag === "memory") limits.memory = megabytes(value, "--memory");
    else if (flag === "memory-swap") limits.swap = megabytes(value, "--memory-swap");
    else if (flag === "cpus") {
      const cpu = Math.round(Number(value) * 1000);
      if (!(cpu > 0)) throw Error("Check --cpus " + value + ".");
      limits.cpu = cpu;
    } else if (flag === "cpuset-cpus") limits.affinity = value;
    else if (flag === "pids-limit") {
      if (!/^[1-9]\d*$/.test(value)) throw Error("Check --pids-limit " + value + ".");
      limits.pids = Number(value);
    } else if (flag === "rm") notes.push("The container is kept after it stops, because StackLab does not apply --rm");
    else if (flag === "pull" && value !== "missing") notes.push("An image you already have is used as it is, because StackLab does not apply --pull");
    else if (flag === "interactive" || flag === "tty") {
      const note = "Open a terminal from the container instead of using -i or -t";
      if (!notes.includes(note)) notes.push(note);
    }
  }
  const used = new Set<string>();
  for (const { host, protocol } of ports) {
    if (used.has(host + protocol)) throw Error("Host port " + host + " is listed twice.");
    used.add(host + protocol);
  }
  if (name && !/^[A-Za-z0-9][\w.-]{1,127}$/.test(name)) throw Error("Check the container name " + name + ".");
  if (!name) {
    name = nameFor(image.text, taken);
    notes.push("Named " + name + " after its image, because the command has no --name");
  }
  const reference = /[:@]/.test(image.text.split("/").pop()!) ? image.text : image.text + ":latest";
  return {
    draft: { name, image: reference, host: null, target: null, ports, limits, command, labels, binds, workdir, entrypoint,
      ...advancedOptions(environment.join("\n"), volumes.join("\n")) },
    notes, secrets: environment.filter(line => secretName(line.split("=")[0])).length,
  };
}

/** Same length as the command, with secret values covered, so it can sit exactly over the editor. */
export function maskRun(source: string): { text: string; image?: { start: number; end: number } } {
  let parsed: Parsed;
  try { parsed = parse(source); }
  catch {
    // Cover values even while the command is incomplete.
    return { text: source.replace(/([\w.-]+)=("[^"]*"?|'[^']*'?|[^\s\\]+)/g, (all, name: string, value: string) =>
      secretName(name) ? name + "=" + value.replace(/[^\s]/g, "•") : all) };
  }
  let text = source;
  for (const { flag, value, word } of parsed.options) if (flag === "env" && value.includes("=") && secretName(value.split("=")[0])) {
    const raw = source.slice(word.start, word.end);
    const cut = raw.indexOf("=", raw.startsWith("--") ? raw.indexOf("=") + 1 : 0) + 1;
    text = text.slice(0, word.start + cut) + raw.slice(cut).replace(/[^\s]/g, "•") + text.slice(word.end);
  }
  return { text, image: parsed.image && { start: parsed.image.start, end: parsed.image.end } };
}

const quote = (text: string) => JSON.stringify(text).replace(/\$/g, "$$$$");

/** A Compose file with the same settings. Secret values become ${NAME}, so the file is safe to commit. */
export function composeFile({ draft }: RunPlan) {
  const lines = ["services:", "  " + quote(draft.name) + ":", "    image: " + quote(draft.image), "    container_name: " + quote(draft.name)];
  const list = (key: string, items: string[] = []) => {
    if (items.length) lines.push("    " + key + ":", ...items.map(item => "      - " + item));
  };
  const limits = draft.limits ?? {};
  if (draft.entrypoint) list("entrypoint", [quote(draft.entrypoint)]);
  list("command", draft.command?.map(quote));
  list("ports", draft.ports?.map(p => quote("127.0.0.1:" + p.host + ":" + p.target + "/" + p.protocol)));
  list("environment", draft.environment?.map(line => {
    const name = line.split("=")[0];
    return secretName(name) ? '"' + name + "=${" + name + ':?Set this value}"' : quote(line);
  }));
  list("volumes", [...draft.volumes ?? [], ...draft.binds ?? []].map(v => quote(v.name + ":" + v.destination + (v.readonly ? ":ro" : ""))));
  list("labels", draft.labels?.map(quote));
  if (draft.workdir) lines.push("    working_dir: " + quote(draft.workdir));
  if (limits.restart) lines.push("    restart: " + quote(limits.restart));
  if (limits.memory) lines.push("    mem_limit: " + limits.memory + "m");
  if (limits.swap) lines.push("    memswap_limit: " + limits.swap + "m");
  if (limits.cpu) lines.push("    cpus: " + limits.cpu / 1000);
  if (limits.affinity) lines.push("    cpuset: " + quote(limits.affinity));
  if (limits.pids) lines.push("    pids_limit: " + limits.pids);
  if (draft.volumes?.length) lines.push("volumes:", ...[...new Set(draft.volumes.map(v => v.name))].flatMap(name =>
    ["  " + quote(name) + ":", "    name: " + quote(name)]));
  return lines.join("\n") + "\n";
}
