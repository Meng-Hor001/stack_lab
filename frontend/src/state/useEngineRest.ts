import { useEffect, useRef } from "react";
import { idleMinutes } from "../domain/idle";
import { desktop, restEngine } from "../inventory";
import type { EngineControl } from "./useEngineControl";
import { useRestMinutes } from "./preferences";
import type { useInventory } from "./useInventory";

/** Stops StackLab Engine after a quiet period. The desktop checks again that nothing runs before it does. */
export function useEngineRest(state: ReturnType<typeof useInventory>, control: EngineControl, stopped: (minutes: number) => void) {
  const minutes = useRestMinutes();
  const enabled = desktop && control.supported && minutes > 0;
  const live = useRef({ state, control, stopped });
  live.current = { state, control, stopped };
  useEffect(() => {
    if (!enabled) return;
    let idle = 0, used = false, asking = false;
    const use = () => { used = true; };
    const events = ["pointerdown", "keydown", "wheel"] as const;
    for (const name of events) window.addEventListener(name, use, { capture: true, passive: true });
    const timer = window.setInterval(async () => {
      if (asking) return;
      const { state, control } = live.current;
      const busy = state.busy || !!control.pending || !!document.querySelector("dialog[open]") ||
        // A hidden window does not follow changes, so only the desktop knows then.
        !document.hidden && state.rows.some(row => row.runtime?.engine === "native" && !["created", "exited", "dead"].includes(row.state));
      idle = idleMinutes(idle, { running: control.running, busy, used });
      used = false;
      if (idle < minutes) return;
      idle = 0;
      asking = true;
      try {
        if (await restEngine(minutes)) {
          await control.check();
          void live.current.state.refresh();
          live.current.stopped(minutes);
        }
      } catch { /* It stays on, and the next quiet period tries again. */ }
      finally { asking = false; }
    }, 60_000);
    return () => {
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, use, { capture: true });
    };
  }, [enabled, minutes]);
}
