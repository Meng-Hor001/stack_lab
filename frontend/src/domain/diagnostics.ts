import type {Container,HistoryEntry as Event} from "./containers";
import type {HistoryEntry} from "./requests";
import {methods} from "./requests.ts";

const allowed = new Set(["create","start","stop","kill","die","restart","pause","resume","unpause","rename","update",
  "oom","health_status: healthy","health_status: unhealthy","health_status: starting"]);
const timestamp = (n:number)=>Number.isSafeInteger(n) && n>0 && n<=8640000000000000;

export function timeline(row:Container, events:Event[], history:HistoryEntry[], selected?:HistoryEntry) {
  const requests = history.filter(r=>r.container===row.id && timestamp(r.start) && methods.includes(r.method) &&
    Number.isInteger(r.status) && r.status>=100 && r.status<=599 && Number.isFinite(r.ms) && r.ms>=0 && r.ms<=120000).slice(0,100);
  const entries = [
    ...events.filter(e=>allowed.has(e.action) && timestamp(e.time*1000)).slice(0,100)
      .map(e=>({at:e.time*1000,kind:"lifecycle" as const,action:e.action})),
    ...requests.map(r=>({at:r.start,kind:"request" as const,method:r.method,status:r.status,ms:r.ms})),
  ].filter(e=>!selected || (e.at>=selected.start-1000 && e.at<=selected.start+selected.ms+1000))
    .sort((a,b)=>b.at-a.at);
  return {requests,report:{
    format:"stacklab-diagnostics-v1",
    correlation:"Approximate. Engine retention and disabled history can leave gaps.",
    scope:selected?"Request window ±1 second":"Retained events and matching history",
    observedNetworkCount:row.networks.length,entries,
  }};
}
