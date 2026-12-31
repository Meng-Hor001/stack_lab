import { destination, resolveRequest, reviewTemplate, type Environment, type Saved } from "./apiLibrary.ts";
import { checkProblem, evaluateChecks, emptyChecks, readPointer } from "./responseChecks.ts";
import { runTest, testProblem } from "./responseTests.ts";
import { capture } from "./captures.ts";
import { fillPath, originOf, pathNames, pathValue, type Draft, type Reply } from "./requests.ts";
import { publishedServices, targetKey } from "./serviceLink.ts";

export type Step = { request:Saved; values:Record<string,string> };
export type Outcome = {
  step:number; method:Draft["method"]; status?:number; ms?:number;
  checks:ReturnType<typeof evaluateChecks>; result:"Passed"|"Failed"|"Cancelled"|"Invalid path"|"Request error"|"Skipped";
};
type Services = ReturnType<typeof publishedServices>;

function build(step:Step, env:Environment|undefined, services:Services, prior?:{origin:string;reply?:Reply}) {
  const r = step.request;
  reviewTemplate(r);
  const values = Object.create(null) as Record<string,string>;
  const names = pathNames(r.url);
  const chained = names.some(name => Object.hasOwn(step.values,name) && step.values[name].startsWith("@/"));
  for (const name of names) {
    let value = Object.hasOwn(step.values,name) ? step.values[name] : "";
    if (value?.startsWith("@/")) {
      if (!prior) throw Error("Choose an earlier request for chained values.");
      if (prior.reply) {
        const data = readPointer(prior.reply,value.slice(1));
        if (typeof data !== "string" && !(typeof data === "number" && Number.isSafeInteger(data))) throw Error();
        value = String(data);
      } else value = "preview";
    }
    if (!value || !pathValue(value)) throw Error("Enter a safe value for " + name + ".");
    values[name] = value;
  }
  const url = fillPath(r.url,values);
  const draft = resolveRequest({...r,url,id:crypto.randomUUID(),auth:null},env);
  const origin = originOf(draft.url);
  reviewTemplate(draft);
  if (names.length && origin !== destination(fillPath(r.url,
    Object.fromEntries(names.map(n=>[n,"fixed"]))),env))
    throw Error("Path values cannot set the destination.");
  if (chained && prior?.origin !== origin) throw Error("Chaining requires the same origin.");
  if (r.target) {
    const service = services.find(s => s.key === targetKey(r.target!) && s.origin === origin);
    if (!service || (!service.generation && r.target.server !== "demo")) throw Error("Refresh the linked service.");
    if (service.generation) draft.link = {...r.target,generation:service.generation};
  }
  return draft;
}

export function planRun(steps:Step[], env:Environment|undefined, services:Services) {
  if (!steps.length || steps.length > 50) throw Error("Select 1–50 requests.");
  let previous:string|undefined;
  // A value saved by an earlier step is unknown until it runs, so its place is held for the review.
  let known = env;
  return steps.map(step => {
    const problem=step.request.checks && checkProblem(step.request.checks);
    if(problem)throw Error(step.request.name+" · "+problem);
    const unfinished=step.request.tests?.map(testProblem).find(Boolean);
    if(unfinished)throw Error(step.request.name+" · "+unfinished);
    const priorOrigin = previous;
    const planned = known;
    const draft = build(step,planned,services,priorOrigin ? {origin:priorOrigin} : undefined);
    if (known) {
      const held = new Map(known.variables.map(v=>[v.key,v]));
      for (const [,key] of step.request.captures ?? []) if (!held.get(key)?.value) held.set(key,{key,value:"preview",secret:false});
      known = {...known,variables:[...held.values()]};
    }
    const origin = originOf(draft.url);
    previous = origin;
    const chained=pathNames(step.request.url).some(name=>Object.hasOwn(step.values,name)&&step.values[name].startsWith("@/"));
    return {step,env,origin,draft,chained,resolve:(reply?:Reply,captured=env) => {
      const next = build(step,captured,services,reply && priorOrigin ? {origin:priorOrigin,reply} : undefined);
      if (originOf(next.url) !== origin) throw Error("Destination changed.");
      return next;
    }};
  });
}

export async function executeRun(plan:ReturnType<typeof planRun>, send:(d:Draft)=>Promise<Reply>,
  signal:AbortSignal, progress:(o:Outcome)=>void, continueOnFailure=false) {
  let prior:Reply|undefined;
  let env = plan[0]?.env;
  for (const [i,item] of plan.entries()) {
    if (signal.aborted) return;
    const row:Outcome = {step:i+1,method:item.draft.method,checks:[],result:"Invalid path"};
    if(item.chained && !prior){
      progress({...row,result:"Skipped"});
      continue;
    }
    try {
      const draft = item.resolve(prior,env);
      row.result = "Request error";
      const reply = prior = await send(draft);
      if (signal.aborted) row.result = "Cancelled";
      else {
        row.status = prior.status;
        row.ms = prior.ms;
        const checks = item.step.request.checks ?? emptyChecks;
        row.checks = [...evaluateChecks(prior,checks),...(item.step.request.tests ?? []).map(test => runTest(reply,test))];
        if (!checks.status && !item.step.request.tests?.some(test => test.from === "status")) row.checks.unshift({label:"HTTP 2xx",passed:prior.status >= 200 && prior.status < 300});
        row.result = row.checks.every(c => c.passed) ? "Passed" : "Failed";
        if (env && row.result === "Passed" && item.step.request.captures?.length)
          env = {...env,variables:capture(env.variables,prior,item.step.request.captures).variables};
      }
    } catch { if (signal.aborted) row.result = "Cancelled"; }
    progress(row);
    if (row.result !== "Passed") {
      prior=undefined;
      if(!continueOnFailure || signal.aborted)return;
    }
  }
}
