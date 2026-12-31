import { useId, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { Environment } from "../domain/apiLibrary";
import { dynamicNames } from "../domain/dynamicValues";

type Field = HTMLInputElement | HTMLTextAreaElement;

export function useVariableSuggestions(env?:Environment) {
  const id = useId();
  const [popup,set] = useState<{field:Field; start:number; end:number; keys:string[]; index:number}>();
  const close = () => set(undefined);
  function suggest(target:EventTarget) {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) ||
        !target.matches('[aria-label="Request URL"], .api-fields input, [aria-label="Request body"], [aria-label="Username or API key header"], [aria-label="Secret"]')) return close();
    const pos = target.selectionStart;
    if (pos === null || pos !== target.selectionEnd) return close();
    const match = target.value.slice(0,pos).match(/\{\{\s*(\$?[\w.-]*)$/);
    if (!match) return close();
    const dynamic = target.type === "password" ? [] : dynamicNames.filter(name => name.toLowerCase().startsWith(match[1].toLowerCase()));
    const keys = [...(env?.variables ?? []).filter(v => (!v.secret || target.type === "password") &&
      v.key.toLowerCase().startsWith(match[1].toLowerCase())).map(v => v.key),...dynamic];
    if (!keys.length) return close();
    const suffix = target.value.slice(pos).match(/^\$?[\w.-]*\s*\}\}/)?.[0] ?? "";
    set({field:target,start:pos-match[0].length,end:pos+suffix.length,keys,index:0});
  }
  function choose(key:string) {
    if (!popup) return;
    const {field,start,end} = popup;
    field.setRangeText("{{" + key + "}}",start,end,"end");
    field.dispatchEvent(new Event("input",{bubbles:true}));
    close();
  }
  function navigate(e:KeyboardEvent) {
    if (!popup || e.target !== popup.field || e.nativeEvent.isComposing) return;
    if (!["Enter","Tab","ArrowDown","ArrowUp","Escape"].includes(e.key) || e.shiftKey || e.metaKey || e.ctrlKey) {
      if (!["Shift","Control","Meta"].includes(e.key)) close();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") return close();
    if (e.key === "Enter" || e.key === "Tab") return choose(popup.keys[popup.index]);
    const count = popup.keys.length;
    const index = (popup.index + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
    set({...popup,index});
    document.getElementById(id+index)?.scrollIntoView({block:"nearest"});
  }
  const rect = popup?.field.getBoundingClientRect();
  const list = popup && rect && createPortal(
    <div className="library-popup variable-options" role="listbox" aria-label="Variables"
      style={{left:Math.max(4,Math.min(rect.left,window.innerWidth-260)),
        ...(rect.bottom+200 < window.innerHeight ? {top:rect.bottom+4} : {bottom:window.innerHeight-rect.top+4})}}
      onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.preventDefault()}>
      {popup.keys.map((key,i) => <button type="button" key={key} id={id+i} role="option" tabIndex={-1}
        aria-selected={i===popup.index} onClick={() => choose(key)}>{key}</button>)}
    </div>,document.body);
  return {list,events:{onInput:(e:{target:EventTarget}) => suggest(e.target),onKeyDownCapture:navigate,
    onBlur:close,onPointerDown:close,onScrollCapture:(e:{target:EventTarget}) => {
      if (popup && e.target !== popup.field && !popup.field.contains(e.target as Node) &&
          !(e.target as Element).closest?.(".variable-options")) close();
    }}};
}
