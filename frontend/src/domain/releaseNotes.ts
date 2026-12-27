export type Release = { version: string; date: string; notes: string };
export type Section = { title: string; text: string[]; items: string[] };
/** Text with its emphasis. Links keep only their words, so notes can never open a page or load anything. */
export type Piece = { text: string; kind?: "code" | "strong" };

const plain = (line: string) => line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
/** Lines that matter on the download page but not inside the app. */
const outside = /^(\[?(code signing|privacy) policy\]?|the windows setup is unsigned)/i;

/** Reads the headings, paragraphs and lists of release notes. Commands and policy links are left out. */
export function readNotes(markdown: string): Section[] {
  const sections: Section[] = [{ title: "", text: [], items: [] }];
  let code = false, joined = false;
  for (const line of markdown.slice(0, 40000).split(/\r?\n/)) {
    const now = sections[sections.length - 1];
    if (/^\s*(```|~~~)/.test(line)) {
      // "Linux and macOS:" introduces the command that is left out.
      if (!code && now.text.at(-1)?.endsWith(":")) now.text.pop();
      code = !code; joined = false;
      continue;
    }
    if (code) continue;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line), item = /^\s*[-*+]\s+(.*)$/.exec(line);
    if (heading) {
      const title = plain(heading[2]);
      // The first line repeats the product and version.
      sections.push({ title: /^StackLab v?\d/i.test(title) ? "" : title, text: [], items: [] });
    } else if (item) now.items.push(plain(item[1]));
    else if (!line.trim()) { joined = false; continue; }
    else if (outside.test(line.trim())) { joined = false; continue; }
    else if (joined && now.items.length) now.items.push(now.items.pop() + " " + plain(line));
    else if (joined && now.text.length) now.text.push(now.text.pop() + " " + plain(line));
    else now.text.push(plain(line));
    joined = !heading;
  }
  return sections.filter(({ text, items }) => text.length || items.length);
}

export function pieces(line: string): Piece[] {
  return line.split(/(`[^`]+`|\*\*[^*]+\*\*)/).filter(Boolean).map(text =>
    /^`[^`]+`$/.test(text) ? { text: text.slice(1, -1), kind: "code" } :
      /^\*\*[^*]+\*\*$/.test(text) ? { text: text.slice(2, -2), kind: "strong" } : { text });
}
