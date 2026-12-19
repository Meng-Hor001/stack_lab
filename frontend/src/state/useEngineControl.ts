import { useEffect, useRef, useState } from "react";
import { engine, multiRuntime, demo, desktop, dockerDesktop, engineState, inspectEngine, manageStacklab, type EngineReport } from "../inventory";
import { commandError } from "../ipc/errors";

/** Tracks the StackLab engine service that the sidebar and Engine Center can start or stop. */
export function useEngineControl(changed: () => void) {
  const supported = demo || (desktop && !dockerDesktop && (multiRuntime || engine==="native"));
  const [report, setReport] = useState<EngineReport>();
  const [pending, wait] = useState<"" | "Starting" | "Stopping">("");
  const [error, fail] = useState("");
  const revision = useRef(0);
  async function check() {
    if (!supported) return;
    const request = ++revision.current;
    try {
      const next = await inspectEngine("native");
      if (request === revision.current) setReport(next);
    } catch {
      if (request === revision.current) setReport(undefined);
    }
  }
  useEffect(() => {
    void check();
    const focus = () => void check();
    window.addEventListener("focus", focus);
    return () => { revision.current++; window.removeEventListener("focus", focus); };
  }, []);
  async function manage(start: boolean) {
    if (pending) return false;
    wait(start ? "Starting" : "Stopping");
    fail("");
    try {
      await manageStacklab(start, "native");
      changed();
      return true;
    } catch (reason) {
      const failure = commandError(reason);
      if (failure.code !== "cancelled") fail(failure.message);
      return false;
    } finally {
      await check();
      wait("");
    }
  }
  return {
    supported, report, pending, error, check, manage,
    status: pending || (!report ? "Checking" : report.active ? "Running" : engineState(report).missing.length ? "Setup required" : "Stopped"),
    running: !!report?.active,
  };
}
export type EngineControl = ReturnType<typeof useEngineControl>;
