import { useEffect, useRef } from "react";
import type { Notice } from "../components/Toast";
import { describe, fresh } from "../domain/alerts";
import { runtimeKey, type Runtime } from "../domain/runtimes";
import { allContainers, desktop, runtimeClient, showAlert } from "../inventory";
import { notifiesDesktop, useWatchesContainers } from "./preferences";

/** Shows a notice here and, when StackLab is not in front, on the desktop. */
export function announce(notice: Notice, show: (notice: Notice) => void) {
  show(notice);
  if (desktop && notifiesDesktop()) void showAlert(notice.title, notice.detail ?? "").catch(() => {});
}

/** Watches every connected runtime for containers that stop by themselves, also while the window is hidden. */
export function useAlerts(sources: Runtime[], show: (notice: Notice) => void) {
  const on = useWatchesContainers();
  const live = useRef({ sources, show });
  live.current = { sources, show };
  useEffect(() => {
    if (!desktop || !on) return;
    let active = true, timer = 0, hidden = 0, sources = live.current.sources;
    const cursors = new Map<string, number>(), seen = new Map<string, number>();
    async function check() {
      // The container list pauses while the window is hidden, so look for engines that started since.
      if (!document.hidden) { hidden = 0; sources = live.current.sources; }
      else if (hidden++ % 4 === 0) sources = await allContainers().then(fleet => fleet.sources, () => sources);
      const found = await Promise.all(sources.map(async source => {
        const key = runtimeKey(source);
        try {
          const [cursor, problems] = await runtimeClient(source.engine).containerProblems(cursors.get(key) ?? 0);
          cursors.set(key, cursor);
          return fresh(problems, key, seen, Date.now());
        } catch { return []; } // The next check reads the same events again.
      }));
      if (!active) return;
      for (const notice of describe(found.flat())) announce({ ...notice, tone: "amber" }, live.current.show);
      timer = window.setTimeout(check, document.hidden ? 15000 : 5000);
    }
    void check();
    return () => { active = false; window.clearTimeout(timer); };
  }, [on]);
}
