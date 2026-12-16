const nav = [
  "Overview",
  "Containers",
  "Images",
  "Networks",
  "Volumes",
  "API client",
  "Logs",
  "Settings",
];

export function Sidebar() {
  return (
    <nav className="flex flex-col gap-1 border-r border-line bg-panel px-3 pt-5 text-soft max-[1191px]:px-1.5 max-[1191px]:py-4">
      {nav.map((n, i) => (
        <div className="flex h-9 items-center gap-2.5 rounded-md px-3 text-[14px] last-of-type:mt-auto aria-[current=page]:bg-[#183b3c] aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_2px_0_var(--color-mint)] max-[1191px]:gap-0 max-[1191px]:text-[0px]"
          key={n}
          aria-current={i === 1 ? "page" : undefined}
          title={i === 1 ? n : "Outside Containers scope"}
        >
          <img
            alt=""
            src={"/icons/" + n.split(" ")[0].toLowerCase() + ".svg"}
          />
          {n}
        </div>
      ))}
      <footer className="mt-1 border-t border-line px-3 py-2.5 font-mono text-[11px] max-[1191px]:hidden">StackLab v0.1 · dev</footer>
    </nav>
  );
}
