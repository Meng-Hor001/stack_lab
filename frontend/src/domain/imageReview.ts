export function validHost(host:string) {
  const [domain,port,...extra] = host.split(":");
  return host.length<=253 && extra.length===0 && (domain==="localhost" || domain.includes(".") || port!==undefined)
    && (port===undefined || (/^[0-9]+$/.test(port) && +port>0 && +port<=65535))
    && domain.split(".").every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s));
}

export function imageReference(host:string, repository:string, tag:string) {
  if (!validHost(host) || host.length+repository.length+1>255 ||
    !repository.split("/").every(part=>/^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/.test(part)) ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(tag)) return "";
  return host+"/"+repository+":"+tag;
}

// Docker Hub may omit both its hostname and the official image namespace.
export function canonicalTag(tag:string) {
  const [first,...rest]=tag.split("/");
  if (rest.length && (first.includes(".") || first.includes(":") || first==="localhost")) {
    if(first!=="docker.io")return tag;
    tag=rest.join("/");
  }
  return "docker.io/"+(tag.includes("/")?"":"library/")+tag;
}

export function splitTag(value:string) {
  if(value.includes("@"))return;
  const full=canonicalTag(value);
  const slash=full.indexOf("/");
  const colon=full.lastIndexOf(":");
  if(colon<slash)return;
  const host=full.slice(0,slash), repository=full.slice(slash+1,colon), tag=full.slice(colon+1);
  if(imageReference(host,repository,tag)===full)return {host,repository,tag};
}
export type ImageCheck={state:"unknown"|"current"|"changed";remote:string;local:string[]};
export type ScanReport={
  counts:number[];
  findings:{level:number;code:string;package:string;installed:string;fixed:string}[];
};
