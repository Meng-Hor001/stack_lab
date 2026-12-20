import { inspectEngine, installRuntime, manageStacklab } from "../inventory";

export type SetupStep = "check" | "install" | "start";
export const setupMessages: Record<SetupStep, string> = {
  check: "Preparing StackLab Engine…",
  install: "Installing required components…",
  start: "Starting StackLab Engine…",
};

/** Install and start StackLab Engine. Returns false when a check still needs attention in Engine Center. */
export async function setupEngine(progress: (step: SetupStep) => void) {
  progress("check");
  let current = await inspectEngine("native");
  if (current.packages.length) {
    progress("install");
    await installRuntime();
    current = await inspectEngine("native");
  }
  if (current.checks.some(check => !check.ok)) return false;
  if (!current.active || !current.server || current.error) {
    progress("start");
    await manageStacklab(true, "native");
  }
  return true;
}
