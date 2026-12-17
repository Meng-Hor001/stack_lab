import type { Page } from "../domain/resources";
const nav = [
  "Engine Center",
  "Overview",
  "Containers",
  "Images",
  "Networks",
  "Volumes",
  "API client",
  "Logs",
  "Settings",
];

function enabled(n: string): n is Page {
  return ["API client", "Overview", "Engine Center", "Containers", "Images", "Networks", "Volumes"].includes(n);
}

export function Sidebar({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  return (
    <nav className="flex min-h-0 flex-col overflow-y-auto gap-1 border-r border-line bg-panel px-3 pt-5 text-soft max-[1191px]:px-1.5 max-[1191px]:py-4">
      {nav.map((n) => (
        <button className="plain disabled:opacity-100! justify-start flex shrink-0 h-9 items-center gap-2.5 rounded-md px-3 text-base last-of-type:mt-auto aria-[current=page]:bg-[#183b3c] aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_2px_0_var(--color-mint)] max-[1191px]:gap-0 "
          key={n}
          aria-current={page === n ? "page" : undefined}
          disabled={!enabled(n)}
          onClick={() => enabled(n) && navigate(n)}
          title={enabled(n) ? n : n + " · Coming soon"}
        >
          <img
            alt=""
            src={n === "Engine Center" ? "/icons/server.svg" : "/icons/" + n.split(" ")[0].toLowerCase() + ".svg"}
          />
          <span className="max-[1191px]:sr-only">{n}</span>
        </button>
      ))}
      <footer className="mt-1 border-t border-line px-3 py-2.5 font-mono text-base max-[1191px]:hidden">StackLab v0.1</footer>
    </nav>
  );
}
