import { useEffect, useRef, useState } from "react";
import { answerUpdate, checkUpdate, desktop, installUpdate } from "../inventory";
import type { UpdateOffer, UpdateProgress } from "../ipc/client";
import { commandError } from "../ipc/errors";

const preference = "stacklab.checkUpdates";
const everyMs = 6 * 3600000;

/** Checks at startup and every six hours unless the user turned it off. Nothing downloads without a click. */
export function useUpdates(canUpdate: () => boolean) {
  const [automatic, setAutomatic] = useState(() => desktop && window.localStorage?.getItem(preference) !== "no");
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [latest, offer] = useState<UpdateOffer | null>(null);
  const [progress, track] = useState<UpdateProgress>();
  const [skipped, skip] = useState("");
  const [accepted, accept] = useState(false);
  const working = useRef(false);

  function start() {
    if (working.current) return false;
    setBusy(working.current = true);
    return true;
  }
  const finish = () => setBusy(working.current = false);

  async function check(quiet = false) {
    if (!start()) return;
    setCheckFailed(false);
    if (!quiet) report("Checking for updates…");
    try {
      const next = await checkUpdate();
      offer(next);
      if (!quiet) skip("");
      report(next ? "StackLab v" + next.version + " is available." : quiet ? "" : "You’re up to date.");
    } catch (error) {
      // A background failure, such as being offline, must not interrupt anyone.
      if (!quiet) {
        setCheckFailed(true);
        offer(null);
        report(commandError(error).message);
      }
    } finally { finish(); }
  }
  async function install() {
    if (!latest?.installable || working.current) return;
    if (!canUpdate()) {
      report("Leave the API client and save your drafts before updating.");
      return;
    }
    if (!start()) return;
    report("Checking the selected release…");
    track([0, null]);
    accept(false);
    try {
      await installUpdate(latest.version, ([received, total]) => {
        track([received, total]);
        report(total === 0 ? "Signature verified. Ready to install." :
          "Downloading · " + (received / 1048576).toFixed(1) + " MiB" + (total ? " of " + (total / 1048576).toFixed(1) + " MiB" : ""));
      });
      report("Restarting StackLab…");
    } catch (error) {
      const failure = commandError(error);
      report(failure.code === "cancelled" ? "Update cancelled. Nothing was installed." : failure.message);
    } finally { track(undefined); finish(); }
  }
  /** Answers the confirmation shown once the download is verified. */
  async function answer(yes: boolean) {
    accept(yes);
    if (yes) report("Installing StackLab v" + latest?.version + "…");
    try { await answerUpdate(yes); }
    catch (error) { track(undefined); report(commandError(error).message); }
  }
  useEffect(() => {
    if (!automatic) return;
    void check(true);
    const timer = window.setInterval(() => void check(true), everyMs);
    return () => window.clearInterval(timer);
  }, [automatic]);

  return {
    automatic, message, busy, checkFailed, latest, progress, accepted, report, check, install, answer,
    ready: progress?.[1] === 0,
    postponed: !!latest && skipped === latest.version,
    postpone: () => skip(latest?.version ?? ""),
    enable(on: boolean) {
      setAutomatic(on);
      try { window.localStorage.setItem(preference, on ? "yes" : "no"); } catch { /* Keep the choice for this session. */ }
    },
  };
}
export type Updates = ReturnType<typeof useUpdates>;
