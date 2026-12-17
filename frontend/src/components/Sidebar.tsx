import { showAbout, version } from "./About";
import type { Page } from "../domain/resources";
const previews: Page[] = ["Images", "Networks", "Volumes", "API client"];
const nav: Page[] = ["Overview", "Containers", ...previews, "Engine Center"];

export function Sidebar({ page, navigate }: { page: Page; navigate: (page: Page) => void }) {
  return (
    <nav className="flex min-h-0 flex-col overflow-y-auto gap-1 border-r border-line bg-panel px-3 pt-5 text-soft max-[1191px]:px-1.5 max-[1191px]:py-4">
      {nav.map((n) => (
        <button className="plain disabled:opacity-100! justify-start flex shrink-0 h-9 items-center gap-2.5 rounded-md px-3 text-base aria-[current=page]:bg-[#183b3c] aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_2px_0_var(--color-mint)] max-[1191px]:gap-0 "
          key={n}
          aria-current={page === n ? "page" : undefined}
          onClick={() => navigate(n)}
          title={previews.includes(n) ? n + " · Preview" : n}
        >
          <img
            alt=""
            src={n === "Engine Center" ? "/icons/server.svg" : "/icons/" + n.split(" ")[0].toLowerCase() + ".svg"}
          />
          <span className="max-[1191px]:sr-only">{n}</span>
          {previews.includes(n) && <small className="ml-auto text-[10px] tracking-wide text-mint max-[1191px]:sr-only">Preview</small>}
        </button>
      ))}
      <button className="plain mt-auto border-t border-line py-3 text-soft" onClick={showAbout} aria-label="About StackLab" title="About StackLab">ⓘ<span className="max-[1191px]:sr-only"> About · v{version}</span></button>
    </nav>
  );
}
