export type Command = {
  id: string; group: "Actions" | "Go to"; icon: string; label: string; detail?: string;
  /** Extra words that find this command without being shown. */
  terms?: string; run: () => void;
};

/** Every typed word must appear. Names that start with the query come first. */
export function findCommands<T extends Pick<Command, "group" | "label" | "detail" | "terms">>(commands: T[], query: string, limit = 8) {
  const text = query.trim().toLowerCase(), words = text.split(/\s+/).filter(Boolean);
  function rank(command: T) {
    const label = command.label.toLowerCase();
    if (!words.every(word => [label, command.detail, command.terms].join(" ").toLowerCase().includes(word))) return 9;
    return !text ? 0 : label === text ? 0 : label.startsWith(text) ? 1 : label.split(/[\s/_-]+/).some(part => part.startsWith(text)) ? 2 : label.includes(text) ? 3 : 4;
  }
  const found = commands.map((command, i) => ({ command, i, rank: rank(command) })).filter(entry => entry.rank < 9)
    .sort((a, b) => a.rank - b.rank || a.i - b.i).map(entry => entry.command);
  return (["Actions", "Go to"] as const).flatMap(group => found.filter(command => command.group === group).slice(0, limit));
}
