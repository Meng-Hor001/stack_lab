import {useEffect,useRef,useState} from "react";
import {demo,desktop,requestHistory} from "../inventory";
import {demoHistory} from "../demo/requests";
import {commandError} from "../ipc/errors";
import {forgetSent} from "./openTabs";
import type {HistoryAction,HistoryEntry} from "../domain/requests";

export type WorkflowRun = {at:number;container:string;engine:string;report:{passed:boolean;started:boolean;steps:{index:number;expected:number;actual:number;ms:number;passed:boolean}[]}};
type History = {timelines:import("../domain/requests").SavedEvents[];workflows:WorkflowRun[];enabled:boolean;entries:HistoryEntry[]};
// Without the desktop store, keep one in-memory history so every screen sees the same entries.
let memory:History = {timelines:[],workflows:[],enabled:true,entries:demo ? demoHistory() : []};
const listeners = new Set<(value:History)=>void>();
const saved = new Event("stacklab-history");

export function useRequestHistory(workspace?:string) {
  const [history,set] = useState<History>(desktop ? {timelines:[],workflows:[],enabled:true,entries:[]} : memory);
  const [error,fail] = useState("");
  const queue = useRef(Promise.resolve());
  function apply(action:HistoryAction) {
    if (action.kind === "clear" && workspace) forgetSent(workspace);
    if (!desktop) {
      if (action.kind === "enable") memory = {...memory,enabled:action.enabled};
      if (action.kind === "clear") memory = {...memory,entries:[]};
      if (action.kind === "append" && memory.enabled)
        memory = {...memory,entries:[action.entry,...memory.entries.slice(0,99)]};
      listeners.forEach(listener => listener(memory));
      return;
    }
    if (!workspace) return;
    return queue.current = queue.current.then(async () => {
      const next = await requestHistory(workspace,action);
      set(next);
      fail("");
      if (action.kind !== "list") window.dispatchEvent(saved);
    }).catch(e => fail("History unavailable. "+commandError(e).message));
  }
  useEffect(()=>{ apply({kind:"list"}); },[workspace]);
  useEffect(()=>{
    if (!desktop) { listeners.add(set); return () => { listeners.delete(set); }; }
    const reload = () => apply({kind:"list"});
    window.addEventListener(saved.type,reload);
    return () => window.removeEventListener(saved.type,reload);
  },[workspace]);
  return {...history,error,apply};
}
