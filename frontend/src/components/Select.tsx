import { Children, isValidElement, useId, useLayoutEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { createPortal } from "react-dom";

function optionText(children: ReactNode) {
  return Children.toArray(children).join("");
}

// Keep native form submission, validation and change events behind the visible trigger.
export function Select({ children, className = "", ...props }: ComponentProps<"select">) {
  const options = Children.toArray(children).flatMap(child => {
    if (!isValidElement<ComponentProps<"option">>(child)) return [];
    const label = optionText(child.props.children);
    return [{ label, value: String(child.props.value ?? label), disabled: child.props.disabled }];
  });
  const id = useId();
  const native = useRef<HTMLSelectElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [local, setLocal] = useState("");
  const [active, setActive] = useState(-1);
  const prefix = useRef({ text: "", time: 0 });
  const selected = Math.max(0, options.findIndex(o => o.value === (props.value ?? local)));
  const open = active >= 0 && !props.disabled;
  const enabled = options.flatMap((o, i) => o.disabled ? [] : [i]);
  const close = () => setActive(-1);
  function show() {
    setActive(enabled.includes(selected) ? selected : enabled[0] ?? -1);
  }
  function choose(index: number) {
    const el = native.current;
    if (!el || !enabled.includes(index)) return;
    close();
    trigger.current?.focus();
    if (index !== el.selectedIndex) {
      el.selectedIndex = index;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  useLayoutEffect(() => {
    const el = native.current;
    const reset = () => setLocal("");
    const form = el?.form;
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  useLayoutEffect(() => {
    const button = trigger.current, panel = menu.current;
    if (!open || !button || !panel) return;
    function position() {
      const rect = button!.getBoundingClientRect();
      const below = innerHeight - rect.bottom - 14;
      const above = rect.top - 14;
      const up = below < Math.min(panel!.scrollHeight, 300) && above > below;
      Object.assign(panel!.style, {
        minWidth: Math.max(160,rect.width) + "px",
        maxHeight: Math.min(300, up ? above : below) + "px",
        top: up ? "auto" : rect.bottom + 6 + "px",
        bottom: up ? innerHeight - rect.top + 6 + "px" : "auto",
      });
      panel!.style.left = Math.max(8, Math.min(rect.left, innerWidth - panel!.offsetWidth - 8)) + "px";
    }
    position();
    function outside(event: Event) {
      if (!panel!.contains(event.target as Node) && !button!.contains(event.target as Node)) close();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", position);
    };
  }, [open]);
  useLayoutEffect(() => {
    const panel = menu.current;
    const item = panel?.children[active] as HTMLElement | undefined;
    if (!panel || !item) return;
    if (item.offsetTop < panel.scrollTop) panel.scrollTop = item.offsetTop - 4;
    else if (item.offsetTop + item.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = item.offsetTop + item.offsetHeight - panel.clientHeight + 4;
  }, [active]);
  function keyDown(event: React.KeyboardEvent) {
    if (event.key === "Tab") { close(); return; }
    if (event.ctrlKey || event.metaKey || event.altKey || !enabled.length) return;
    const key = event.key;
    if (key === "Escape" && open) close();
    else if (key === "Enter" || key === " ") open ? choose(active) : show();
    else if (key === "Home") setActive(enabled[0]);
    else if (key === "End") setActive(enabled[enabled.length - 1]);
    else if (key === "ArrowUp" || key === "ArrowDown") {
      if (!open) show();
      else setActive(enabled[(enabled.indexOf(active) + (key === "ArrowUp" ? -1 : 1) + enabled.length) % enabled.length]);
    } else if (key.length === 1) {
      const now = Date.now();
      const text = (now - prefix.current.time < 600 ? prefix.current.text : "") + key.toLowerCase();
      prefix.current = { text, time: now };
      const match = enabled.find(i => options[i].label.toLowerCase().startsWith(text));
      if (match != null) setActive(match);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const label = props["aria-label"] ?? (props.name === "image" ? "Local image" : props.name === "runtime" ? "Runtime" : "Workspace");
  return <>
    <button ref={trigger} type="button" role="combobox" aria-label={label} aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? id + active : undefined}
      aria-required={props.required} disabled={props.disabled} className={"sl-select " + className}
      onKeyDown={keyDown} onClick={e => { e.currentTarget.focus(); open ? close() : show(); }}>
      <span className="truncate block">{options[selected]?.label}</span>
      <img src="/icons/chevron.svg" alt=""/>
    </button>
    <select {...props} hidden tabIndex={-1} aria-hidden="true" ref={native}
      onInvalid={e => { e.preventDefault(); trigger.current?.focus(); show(); }}
      onChange={e => { setLocal(e.target.value); props.onChange?.(e); }}>{children}</select>
    {open && createPortal(<div ref={menu} id={id} role="listbox" aria-label={label} className="sl-options"
      onMouseDown={e => e.preventDefault()}>
      {options.map((o,i) => <div key={i} id={id+i} role="option" aria-selected={selected === i}
        aria-disabled={!!o.disabled} data-highlighted={active === i} title={o.label}
        onPointerMove={() => { if (!o.disabled && active !== i) setActive(i); }}
        onClick={e => { e.preventDefault(); choose(i); }}>
        <div className="truncate">{o.label}</div>
        {selected === i && <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m3 8 3 3 7-7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>}
      </div>)}
    </div>, trigger.current?.closest("dialog") ?? document.body)}
  </>;
}
