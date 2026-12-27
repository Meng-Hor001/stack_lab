import { useEffect, useRef, useState } from "react";
import { findCommands, type Command } from "../domain/palette";
import { Icon } from "./Icon";
import "./CommandPalette.css";

export type PaletteCommand = Omit<Command, "icon"> & { icon: React.ComponentProps<typeof Icon>["name"] };

/** Ctrl K. Finds pages, Docker resources, saved requests and settings, and starts common actions. */
export function CommandPalette({ commands, close }: { commands: PaletteCommand[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, search] = useState("");
  const [at, move] = useState(0);
  const found = findCommands(commands, query);
  const active = Math.min(at, found.length - 1);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [active, query]);
  function run(command?: PaletteCommand) {
    if (!command) return;
    // Close first, so a dialog that the command opens gets the focus.
    dialog.current?.close();
    close();
    command.run();
  }
  return <dialog ref={dialog} className="palette" aria-label="Search or run" onClose={close} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
    <div className="palette-search"><Icon name="search" size={18}/>
      <input autoFocus role="combobox" aria-expanded="true" aria-controls="palette-list" aria-label="Search or run" aria-activedescendant={found.length ? "palette-" + active : undefined}
        placeholder="Search containers, images, requests or settings" autoComplete="off" spellCheck={false} value={query}
        onChange={event => { search(event.target.value); move(0); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
          if (step && found.length) { event.preventDefault(); move((active + step + found.length) % found.length); }
          if (event.key === "Enter") { event.preventDefault(); run(found[active]); }
        }}/><kbd>Esc</kbd></div>
    <div ref={list} id="palette-list" role="listbox" aria-label="Results" className="palette-list">
      {found.map((command, i) => <div key={command.id} role="presentation">
        {command.group !== found[i - 1]?.group && <h2 role="presentation">{command.group}</h2>}
        <div id={"palette-" + i} role="option" aria-selected={i === active} onPointerMove={() => { if (i !== active) move(i); }} onClick={() => run(command)}>
          <Icon name={command.icon} size={18}/><b>{command.label}</b><small>{command.detail}</small>{i === active && <kbd>Enter</kbd>}</div></div>)}
      {!found.length && <p role="status">Nothing matches “{query.trim()}”</p>}
    </div>
    <footer><span><kbd>↑ ↓</kbd>Move</span><span><kbd>Enter</kbd>Run</span><small>Stopping always asks first</small></footer>
  </dialog>;
}
