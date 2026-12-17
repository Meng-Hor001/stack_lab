export function Splitter({ side, size, onResize }: {
  side: boolean;
  size: number;
  onResize: (value: number) => void;
}) {
  const move = (value: number) =>
    side
      ? onResize(Math.min(570, Math.max(325, value)))
      : onResize(Math.min(window.innerHeight - 215, Math.max(225, value)));
  return (
    <div
      role="separator"
      aria-label={side ? "Inspector width" : "Inventory height"}
      aria-orientation={side ? "vertical" : "horizontal"}
      tabIndex={0}
      className={`absolute left-0 z-3 touch-none after:block after:rounded after:bg-muted hover:after:bg-mint ${
        side
          ? "top-0 flex h-full w-[7px] cursor-col-resize items-center after:h-7 after:w-[3px]"
          : "-bottom-1 h-2 w-full cursor-row-resize after:mx-auto after:my-[3px] after:h-[3px] after:w-7"
      }`}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          move(side ? window.innerWidth - e.clientX : e.clientY - (e.currentTarget.parentElement?.getBoundingClientRect().top ?? 0));
      }}
      onKeyDown={(e) => {
        const delta = side
          ? { ArrowLeft: 16, ArrowRight: -16 }[e.key]
          : { ArrowUp: -16, ArrowDown: 16 }[e.key];
        if (delta) {
          e.preventDefault();
          move(size + delta);
        }
      }}
    />
  );
}
