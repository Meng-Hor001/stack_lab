import { useEffect, useRef, useState, type ReactNode } from "react";

export function ApiPanes({stacked, request, response, label, initial = 50, most = 65}: {
  /** Share of the first pane, and the most it can take. */
  initial?:number; most?:number;
  label?:string; stacked:boolean; request:ReactNode; response:ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [sizes, setSizes] = useState({stack:initial, split:initial});
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width < 720));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const vertical = stacked || narrow;
  const key = vertical ? "stack" : "split";
  const size = sizes[key];
  function resize(value:number) {
    setSizes(old => ({...old, [key]: Math.max(35, Math.min(most, Math.round(value)))}));
  }
  const track = `minmax(0,${size}fr) 7px minmax(0,${100-size}fr)`;
  return <div ref={ref} className="api-panes" data-stacked={vertical}
    style={vertical ? {gridTemplateRows:track} : {gridTemplateColumns:track}}>
    {request}
    <div role="separator" tabIndex={0} className="api-divider" aria-label={label ?? "Resize request and response"}
      aria-valuemin={35} aria-valuemax={most} aria-valuenow={size}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      title="Drag to resize · Double-click to reset"
      onDoubleClick={() => resize(initial)}
      onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={e => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const rect = ref.current!.getBoundingClientRect();
        resize(100 * (vertical ? (e.clientY-rect.top)/rect.height : (e.clientX-rect.left)/rect.width));
      }}
      onKeyDown={e => {
        const delta = vertical ? {ArrowDown:5,ArrowUp:-5}[e.key] : {ArrowLeft:-5,ArrowRight:5}[e.key];
        if (delta) { e.preventDefault(); resize(size+delta); }
      }}/>
    {response}
  </div>;
}
