import { useMemo } from "react";
import type { Container } from "../domain/containers";
import { resourceRows, type ResourceGroup, type ResourcePage } from "../domain/resources";
import { Icon } from "./Icon";

const pages = ["Images","Networks","Volumes"] as const;
const icons = { Images:"cube", Networks:"network", Volumes:"volume" } as const;

export function ResourceLinks({row,groups,inspect}:{
  row:Container; groups?:ResourceGroup[]; inspect:(page:ResourcePage,key:string)=>void;
}) {
  const links=useMemo(()=>{
    const owned=groups?.filter(g=>row.runtime ?
      g.runtime===row.runtime.label && g.data.server===row.runtime.server : true);
    if (!owned?.length || !owned[0].data.references) return;
    return pages.flatMap(page=>resourceRows(owned,page)
      .filter(r=>r.services.some(s=>s.id===row.id))
      .map(resource=>({page,resource})));
  },[groups,row]);
  return <details className="resource-links">
    <summary>Image, volumes and networks{links && " ("+links.length+")"}</summary>
    {!links ? <p>{groups ? "References unavailable. Refresh the inventory." : "Loading resources…"}</p> :
      !links.length ? <p>This container uses none.</p> :
      <ul>{links.map(({page,resource:r})=>{
        const others=r.services.filter(s=>s.id!==row.id);
        return <li key={page+r.key}>
          <button className="plain" onClick={()=>inspect(page,r.key)} title={r.title}>
            <Icon name={icons[page]} size={16}/>
            <span className="truncate">{r.title}</span><Icon name="chevron" size={14}/>
          </button>
          <small>{page} · {others.length ? "Shared with "+others.map(s=>s.name).join(", ") : "Only this container"}</small>
        </li>;
      })}</ul>}
  </details>;
}
