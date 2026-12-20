import type {Reply} from "./requests.ts";

type Change = {field:string; before?:string; after?:string};
const limit = 100;
const clip = (s:string) => s.length > 256 ? s.slice(0,256)+"…" : s;

// Keep repeated header values in wire order. Never copy credential headers into the diff.
function headers(reply:Reply) {
  const groups = new Map<string,string[]>();
  for (const [key,value] of reply.headers) {
    const name = key.toLowerCase();
    const values = groups.get(name) ?? [];
    values.push(value);
    groups.set(name,values);
  }
  return groups;
}
function compareHeaders(previous:Reply,current:Reply) {
  const left=headers(previous), right=headers(current);
  const changes:Change[]=[];
  for(const field of new Set([...left.keys(),...right.keys()])) {
    const before=JSON.stringify(left.get(field)), after=JSON.stringify(right.get(field));
    if(before===after)continue;
    const display=(v:string|undefined)=>v===undefined?undefined:
      /authorization|cookie|secret|token|api[-_]?key|password/i.test(field)?"[masked]":clip(v);
    changes.push({field,before:display(before),after:display(after)});
  }
  return changes;
}

// A duplicate key or an imprecise number must not disappear in a parsed comparison.
function parse(text:string):unknown {
  if(text.length>256_000)throw Error();
  const parsed:unknown=JSON.parse(text);
  const keys:Set<string>[]=[];
  for(const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/g)){
    if(token==="{")keys.push(new Set());
    else if(token==="}")keys.pop();
    else if(token.endsWith(":")){
      const name=JSON.parse(token.slice(0,-1));
      const at=keys.at(-1)!;
      if(at.has(name))throw Error();
      at.add(name);
    }else if(!token.startsWith('"') && JSON.stringify(Number(token))!==token)throw Error();
  }
  return parsed;
}

export function compareResponses(previous:Reply,current:Reply){
  const headerChanges=compareHeaders(previous,current);
  const changes:Change[]=[];
  let limited=false;
  function add(field:string,before?:string,after?:string){
    if(changes.length>=limit){limited=true;return;}
    changes.push({field:clip(field),before:before===undefined?undefined:clip(before),after:after===undefined?undefined:clip(after)});
  }
  function visit(a:unknown,b:unknown,path:string,depth:number){
    if(a===b || limited)return;
    if(depth>40)throw Error();
    if(a && b && typeof a==="object" && typeof b==="object" && Array.isArray(a)===Array.isArray(b)){
      const get=(o:object,k:string)=>Object.hasOwn(o,k)?(o as Record<string,unknown>)[k]:undefined;
      for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
        if(limited)break;
        visit(get(a,key),get(b,key),path+"/"+key.replaceAll("~","~0").replaceAll("/","~1"),depth+1);
      }
    }else add(path||"(root)",JSON.stringify(a),JSON.stringify(b));
  }
  let mode="JSON";
  if(previous.binary||current.binary||previous.truncated||current.truncated)mode="Unavailable";
  else if(previous.body===current.body)mode="Identical";
  else {
    try { visit(parse(previous.body),parse(current.body),"",0); }
    catch {
      mode="Text";changes.length=0;limited=false;
      const a=previous.body.split("\n"), b=current.body.split("\n");
      for(let i=0;i<Math.max(a.length,b.length)&&!limited;i++){
        if(a[i]!==b[i])add("Line "+(i+1),a[i],b[i]);
      }
    }
  }
  return {headerChanges,changes,limited,mode};
}
