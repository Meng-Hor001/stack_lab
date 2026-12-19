import type { Runtime } from "../domain/runtimes";

/** Connection facts shared by every screen. */
export type Session = {
  openCenter: () => void;
  server: string;
  busy: boolean;
  onRefresh: () => void;
  sources?: Runtime[];
  failures?: string[];
};
