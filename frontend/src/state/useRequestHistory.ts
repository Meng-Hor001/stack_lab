import {useEffect,useRef,useState} from "react";
import {desktop,requestHistory} from "../inventory";
import {commandError} from "../ipc/errors";
import type {HistoryAction,HistoryEntry} from "../domain/requests";

export function useRequestHistory(workspace?:string) {
  const [history,set] = useState<{enabled:boolean;entries:HistoryEntry[]}>({enabled:true,entries:[]});
  const [error,fail] = useState("");
  const queue = useRef(Promise.resolve());
  function apply(action:HistoryAction) {
    if (!desktop) {
      set(old => {
        if (action.kind === "enable") return {...old,enabled:action.enabled};
        if (action.kind === "clear") return {...old,entries:[]};
        if (action.kind === "append" && old.enabled)
          return {...old,entries:[action.entry,...old.entries.slice(0,99)]};
        return old;
      });
      return;
    }
    if (!workspace) return;
    queue.current = queue.current.then(async () => {
      const next = await requestHistory(workspace,action);
      set(next);
      fail("");
    }).catch(e => fail("History unavailable. "+commandError(e).message));
  }
  useEffect(()=>{ apply({kind:"list"}); },[workspace]);
  return {...history,error,apply};
}
