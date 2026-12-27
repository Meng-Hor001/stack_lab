import { demo, desktop } from "../inventory";
import { addSent, readDrafts, readSent, readTabs, writeDrafts, writeTabs, type OpenTab, type ProtocolDrafts, type SentRequest } from "../domain/openTabs";

import { mockPrefix } from "./mocks";

const prefix = "stacklab.tabs.", sentPrefix = "stacklab.sent.", draftPrefix = "stacklab.drafts.";
// The demo shares this storage with live workspaces, so it neither reads nor clears it.
const disk = desktop && !demo;
/** Complete tabs, with session credentials and responses, until the app closes. */
const memory = new Map<string,OpenTab[]>();
const sent = new Map<string,SentRequest[]>();
const drafts = new Map<string,ProtocolDrafts>();

export function openTabs(workspace:string):OpenTab[] {
  const kept = memory.get(workspace);
  if (kept) return kept;
  try { return disk ? readTabs(window.localStorage.getItem(prefix + workspace)) : []; } catch { return []; }
}
export function keepTabs(workspace:string, tabs:OpenTab[]) { memory.set(workspace,tabs); }
export function storeTabs(workspace:string) {
  const tabs = memory.get(workspace);
  if (!disk || !tabs) return;
  try { window.localStorage.setItem(prefix + workspace,writeTabs(tabs)); }
  catch { /* Without storage the tabs still last until the app closes. */ }
}
/** Requests that History can reopen. */
export function sentRequests(workspace:string):SentRequest[] {
  let rows = sent.get(workspace);
  if (!rows) {
    try { rows = disk ? readSent(window.localStorage.getItem(sentPrefix + workspace)) : []; } catch { rows = []; }
    sent.set(workspace,rows);
  }
  return rows;
}
export function rememberSent(workspace:string, row:SentRequest) {
  const rows = addSent(sentRequests(workspace),row);
  sent.set(workspace,rows);
  if (!disk) return;
  try { window.localStorage.setItem(sentPrefix + workspace,JSON.stringify(rows)); }
  catch { /* Without storage they still last until the app closes. */ }
}
export function forgetSent(workspace:string) {
  sent.delete(workspace);
  if (!disk) return;
  try { window.localStorage.removeItem(sentPrefix + workspace); } catch { /* Nothing was stored. */ }
}
/** What was typed in Streams and gRPC, with credentials only until the app closes. */
export function protocolDrafts(workspace:string):ProtocolDrafts {
  let kept = drafts.get(workspace);
  if (!kept) {
    try { kept = disk ? readDrafts(window.localStorage.getItem(draftPrefix + workspace)) : {}; } catch { kept = {}; }
    drafts.set(workspace,kept);
  }
  return kept;
}
export function keepDraft(workspace:string, change:ProtocolDrafts) {
  const next = {...protocolDrafts(workspace),...change};
  drafts.set(workspace,next);
  if (!disk) return;
  try { window.localStorage.setItem(draftPrefix + workspace,writeDrafts(next)); }
  catch { /* Without storage they still last until the app closes. */ }
}
/** Forgets the tabs and sent requests of deleted workspaces. */
export function pruneTabs(workspaces:string[]) {
  const live = new Set(workspaces);
  for (const map of [memory,sent,drafts]) for (const id of map.keys()) if (!live.has(id)) map.delete(id);
  if (!disk) return;
  try {
    for (const key of Object.keys(window.localStorage))
      if ([prefix,sentPrefix,draftPrefix,mockPrefix].some(start => key.startsWith(start) && !live.has(key.slice(start.length)))) window.localStorage.removeItem(key);
  } catch { /* Nothing was stored. */ }
}
