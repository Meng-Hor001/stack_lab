import {useMemo,type ReactNode} from "react";
import {compareResponses} from "../domain/responseDiff";
import type {Reply} from "../domain/requests";

export function ResponseComparison({previous,current,pinned,toggle,full}:{
  previous:Reply;current:Reply;pinned:boolean;toggle:()=>void;full?:ReactNode;
}){
  const diff=useMemo(()=>compareResponses(previous,current),[previous,current]);
  const delta=(n:number)=>n>0?"+"+n:String(n);
  const rows=(changes:typeof diff.changes)=>changes.map(({field,before,after},i)=>
    <tr key={i}><th scope="row">{field}</th>
      <td data-tone={before===undefined?undefined:"danger"}>{before??"Absent"}</td>
      <td data-tone={after===undefined?undefined:"mint"}>{after??"Absent"}</td></tr>);
  return <div className="response-diff" tabIndex={0}>
    <div><strong>{pinned?"Pinned response":"Previous response"}</strong>{full}
      <button className="btn small" onClick={toggle}>{pinned?"Unpin":"Pin baseline"}</button></div>
    <table><thead><tr><th>Field</th><th>{pinned?"Baseline":"Previous"}</th><th>Current</th></tr></thead>
      <tbody>
        <tr><th scope="row">Status</th><td>{previous.status}</td><td>{current.status}</td></tr>
        <tr><th scope="row">Time</th><td>{previous.ms} ms</td><td>{current.ms} ms ({delta(current.ms-previous.ms)})</td></tr>
        <tr><th scope="row">Size</th><td>{previous.bytes} B</td><td>{current.bytes} B ({delta(current.bytes-previous.bytes)})</td></tr>
        <tr><th colSpan={3}>Headers · {diff.headerChanges.length} changed</th></tr>
        {rows(diff.headerChanges)}
        <tr><th colSpan={3}>Body · {diff.mode==="Unavailable"?"Binary or truncated response":diff.changes.length?
          diff.mode+" · "+diff.changes.length+(diff.limited?"+":"")+" changes":"No changes"}</th></tr>
        {rows(diff.changes)}
      </tbody>
    </table>
    {diff.limited && <p>Showing the first 100 changes.</p>}
    <small>Long values are shortened. Responses stay in this tab.</small>
  </div>;
}
