import { useEffect, useRef, useState } from "react";
import { runtimeClient } from "../inventory";
import { commandError } from "../ipc/errors";
import type { Engine } from "./engine";

const most = 1000;

/** One long job of the desktop with its output, moved bytes and a Cancel button. */
export function useTransfer() {
  const [busy, wait] = useState(false);
  const [lines, show] = useState<string[]>([]);
  const [moved, move] = useState(0);
  const [error, fail] = useState("");
  const [done, finish] = useState("");
  const job = useRef<{ id: string; engine: Engine }>(undefined);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  /** Returns whether the job succeeded. A cancelled job shows nothing. */
  async function run(engine: Engine, work: (id: string, receive: (lines: string[]) => void) => Promise<string>) {
    if (job.current) return false;
    const id = crypto.randomUUID();
    job.current = { id, engine };
    wait(true); show([]); move(0); fail(""); finish("");
    const timer = window.setInterval(() => void runtimeClient(engine).volumeControl(id, false)
      .then(([, bytes]) => { if (job.current?.id === id && mounted.current) move(bytes); }).catch(() => {}), 500);
    try {
      const text = await work(id, more => { if (mounted.current) show(old => [...old, ...more].slice(-most)); });
      if (mounted.current) finish(text);
      return true;
    } catch (reason) {
      const problem = commandError(reason);
      if (mounted.current && problem.code !== "cancelled") fail(problem.message);
      return false;
    } finally {
      window.clearInterval(timer);
      job.current = undefined;
      if (mounted.current) wait(false);
    }
  }
  return { busy, lines, moved, error, done, run,
    cancel: () => { if (job.current) void runtimeClient(job.current.engine).volumeControl(job.current.id, true).catch(() => {}); },
    clear: () => { show([]); move(0); fail(""); finish(""); } };
}
