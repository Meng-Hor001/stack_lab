export type Word = { text: string; start: number; end: number };

/** Splits one pasted command the way a shell would, without running or expanding anything.
 *  Also accepts the line endings of Command Prompt (^) and PowerShell (`), and unquoted Windows paths. */
export function shellWords(source: string): Word[] {
  const words: Word[] = [];
  let word: Word | undefined;
  const push = (text: string, start: number, end: number) => {
    word = word ? { text: word.text + text, start: word.start, end } : { text, start, end };
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const line = /^[\\^`][ \t]*\r?\n/.exec(source.slice(i, i + 80));
    if (line) { i += line[0].length - 1; continue; }
    if (c === "\\") {
      // C:\Users is a folder, not an escaped U. A doubled backslash still means one.
      if (/(?:^|=)[A-Za-z]:(?:\\[^:]*)?$/.test(word?.text ?? "") && /[^\s"'\\]/.test(source[i + 1] ?? "")) { push(c, i, i + 1); continue; }
      if (i + 1 >= source.length) throw Error("The command ends with an unfinished \\.");
      push(source[++i], i - 1, i + 1);
    } else if (c === "'" || c === '"' || (c === "$" && source[i + 1] === "'")) {
      const start = i, ansi = c === "$";
      if (ansi) i++;
      const quote = source[i];
      let text = "";
      for (i++; i < source.length && source[i] !== quote; i++) {
        if (source[i] === "\\" && quote === '"' && /["\\$`\n]/.test(source[i + 1] ?? "")) {
          i++;
          if (source[i] !== "\n") text += source[i];
        } else if (source[i] === "\\" && ansi) {
          const next = source[++i];
          if (next === "u" && /^[0-9a-fA-F]{4}/.test(source.slice(i + 1))) {
            text += String.fromCharCode(parseInt(source.slice(i + 1, i + 5), 16));
            i += 4;
          } else text += ({ n: "\n", t: "\t", r: "\r" } as Record<string, string>)[next] ?? next;
        } else if (quote === '"' && (source[i] === "`" || source[i] === "$" && /[\w({]/.test(source[i + 1] ?? ""))) {
          throw Error("Replace shell variables such as $NAME with their values first.");
        } else text += source[i];
      }
      if (i >= source.length) throw Error("A quote is not closed.");
      push(text, start, i + 1);
    } else if (/\s/.test(c)) {
      if (word) { words.push(word); word = undefined; }
      if (c === "\n" && words.length && source.slice(i).trim()) throw Error("Paste one command. End each line with \\ to continue it.");
    } else if (/[|&;<>()`]/.test(c)) {
      throw Error("Paste one command without pipes, redirects or other shell syntax.");
    } else if (c === "$" && /[\w({]/.test(source[i + 1] ?? "")) {
      throw Error("Replace shell variables such as $NAME with their values first.");
    } else if (c === "#" && !word) {
      throw Error("Remove the comment from the command.");
    } else push(c, i, i + 1);
  }
  if (word) words.push(word);
  return words;
}

/** True for names that usually hold a password, key or token. */
export const secretName = (name: string) =>
  /pass(?:word|wd|phrase)?|pwd|secret|token|credential|private|(?:^|[_\-.])key$|api_?key|auth/i.test(name);
