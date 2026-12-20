import { healthPort, type Container, type Port } from "./containers.ts";
import { isRemote, rowKey, type Profile } from "./runtimes.ts";
import { originOf } from "./requests.ts";

export type Target = {engine:Profile; server:string; container:string; port:Port};
export type Link = Target & {generation:string};

export function targetKey(t:Target) {
  return JSON.stringify([t.engine,t.server,t.container,t.port.ip,t.port.host,t.port.target]);
}

export function publishedServices(rows:Container[]) {
  return rows.filter(row => row.state === "running" && !isRemote(row.runtime)).flatMap(row =>
    row.ports.filter(healthPort).map(port => {
      const target:Target = {engine:row.runtime?.engine ?? "local",server:row.runtime?.server ?? "demo",
        container:row.id,port};
      return {target,key:targetKey(target),generation:row.runtime?.connection?.generation,
        id:rowKey(row),name:row.name,runtime:row.runtime?.label ?? "Demo",
        origin:originOf("http://127.0.0.1:" + port.host)};
    }));
}

export function reviewedService(services:ReturnType<typeof publishedServices>, target:Target,
  generation:string | undefined, origin:string) {
  return services.find(s => s.key === targetKey(target) && s.generation === generation && s.origin === origin);
}
