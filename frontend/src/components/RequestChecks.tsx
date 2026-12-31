import { useState } from "react";
import { checkProblem, emptyChecks, evaluateChecks, type Checks } from "../domain/responseChecks";
import type { Pair, Reply } from "../domain/requests";
import { hasPath, needsValue, newTest, opsFor, runTest, testLimit, testOps, testProblem, testSources, toPointer, valueTypes, type ResponseTest, type TestOp } from "../domain/responseTests";
import { sameTest, suggestTests } from "../domain/responseData";
import { Icon } from "./Icon";
import { Select } from "./Select";

const kinds = { status: "Status", milliseconds: "Duration", header: "Header", json: "JSON value" };
type Kind = keyof typeof kinds;
const all = Object.keys(kinds) as Kind[];
const part = (checks: Checks, kind: Kind): Partial<Checks> => kind === "json" ? { pointer: checks.pointer, expected: checks.expected } : { [kind]: checks[kind] };
const filled = (checks: Checks, kind: Kind) => Object.values(part(checks, kind)).some(Boolean);

export const checkCount = (checks: Checks) => all.filter(kind => filled(checks, kind)).length;
/** The result of each check that is filled in. */
export const outcomes = (reply: Reply, checks: Checks) => all.filter(kind => filled(checks, kind))
  .map(kind => ({ kind, ...evaluateChecks(reply, { ...emptyChecks, ...part(checks, kind) })[0] }));

/** What the response must match, and which of its values later requests can use. */
export function RequestChecks({ checks, setChecks, tests, setTests, captures, setCaptures, result, environment, saved }: {
  checks: Checks; setChecks: (next: Checks) => void; tests: ResponseTest[]; setTests: (next: ResponseTest[]) => void; captures: Pair[]; setCaptures: (next: Pair[]) => void;
  /** Set only while the response belongs to the request as it is now. */
  result?: Reply; environment?: string; saved?: string;
}) {
  const [shown, show] = useState<Kind[]>(() => all.filter(kind => filled(checks, kind)));
  const results = new Map(result ? outcomes(result, checks).map(item => [item.kind, item]) : []);
  // Requests saved by older versions can have these fixed checks. They keep working beside the tests.
  const unused = all.filter(kind => !shown.includes(kind));
  const ideas = result ? suggestTests(result).filter(idea => !tests.some(test => sameTest(test, idea))) : [];
  const problem = checkProblem(checks);
  const set = (patch: Partial<Checks>) => setChecks({ ...checks, ...patch });
  const input = (key: keyof Checks, label: string, placeholder: string) => <input aria-label={label} autoComplete="off" spellCheck={false} maxLength={512}
    placeholder={placeholder} value={checks[key]} onChange={e => set({ [key]: e.target.value })}/>;
  const blank = (kind: Kind) => kind === "json" ? { pointer: "", expected: "" } : { [kind]: "" };
  return <div className="request-checks">
    <section><h3>Tests</h3>
      {!shown.length && !tests.length && <p className="api-note">Set what a good response looks like. StackLab checks it each time you press Send.</p>}
      {shown.map(kind => {
        const outcome = results.get(kind);
        return <div className="check-row" key={kind}>
          <span data-tone={outcome && (outcome.passed ? "mint" : "danger")}>{outcome && <Icon name={outcome.passed ? "check" : "close"} size={14}/>}
            {outcome && <span className="sr-only">{outcome.passed ? "Passed" : "Failed"}</span>}</span>
          <Select aria-label="Check" value={kind} onChange={e => {
            const next = e.target.value as Kind;
            show(shown.map(item => item === kind ? next : item));
            set(blank(kind));
          }}>{all.filter(item => item === kind || unused.includes(item)).map(item => <option key={item} value={item}>{kinds[item]}</option>)}</Select>
          {kind === "status" ? <><i>is</i>{input("status", "Expected status", "200")}</> :
            kind === "milliseconds" ? <><i>at most, in ms</i>{input("milliseconds", "Maximum time in milliseconds", "500")}</> :
            kind === "header" ? <>{input("header", "Required header", "Content-Type")}<i>exists</i></> :
            <>{input("pointer", "JSON pointer", "/status")}{input("expected", "Expected JSON value", '"paid"')}</>}
          <button type="button" className="icon-btn" aria-label={"Remove " + kinds[kind] + " check"} title="Remove check"
            onClick={() => { show(shown.filter(item => item !== kind)); set(blank(kind)); }}><Icon name="close" size={12}/></button>
          {outcome && !outcome.passed && <small>{outcome.label}</small>}
        </div>;
      })}
      {problem && <p role="alert" data-tone="danger">{problem}</p>}
      {tests.map((test, i) => {
        const edit = (patch: Partial<ResponseTest>) => setTests(tests.map((row, j) => i === j ? { ...row, ...patch } : row));
        const outcome = result && !testProblem(test) ? runTest(result, test) : undefined;
        const place = "test " + (i + 1);
        return <div className="test-row" key={i}>
          <span data-tone={outcome && (outcome.passed ? "mint" : "danger")}>{outcome && <><Icon name={outcome.passed ? "check" : "close"} size={14}/>
            <span className="sr-only">{outcome.passed ? "Passed" : "Failed"}</span></>}</span>
          <div className="test-parts"><div><Select aria-label={"Where, " + place} value={test.from} onChange={e => {
            const from = e.target.value as ResponseTest["from"];
            edit({ from, path: "", op: opsFor(from).includes(test.op) ? test.op : opsFor(from)[0], ...(from === "status" ? { value: "200" } : from === "time" ? { op: "below", value: "500" } : test.from === "status" || test.from === "time" ? { value: "" } : {}) });
          }}>{Object.entries(testSources).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select>
          {hasPath(test.from) && <input aria-label={"Path, " + place} autoComplete="off" spellCheck={false} maxLength={512}
            placeholder={test.from === "json" ? "data.items[0].id" : "Content-Type"} value={test.path} onChange={e => edit({ path: e.target.value })}/>}</div>
          <div><Select aria-label={"Rule, " + place} value={test.op} onChange={e => {
            const op = e.target.value as TestOp;
            edit({ op, value: op === "type" ? "string" : !needsValue(op) || test.op === "type" ? "" : test.value });
          }}>{opsFor(test.from).map(op => <option key={op} value={op}>{testOps[op]}</option>)}</Select>
          {test.op === "type" ? <Select aria-label={"Type, " + place} value={test.value} onChange={e => edit({ value: e.target.value })}>{valueTypes.map(name => <option key={name}>{name}</option>)}</Select> :
            needsValue(test.op) ? <input aria-label={"Expected, " + place} autoComplete="off" spellCheck={false} maxLength={2048} placeholder="Value" value={test.value} onChange={e => edit({ value: e.target.value })}/> : <span/>}</div></div>
          <button type="button" className="icon-btn" aria-label={"Remove " + place} title="Remove" onClick={() => setTests(tests.filter((_, j) => i !== j))}><Icon name="close" size={12}/></button>
          {outcome && !outcome.passed && <small>{outcome.label}</small>}
          {(test.path || test.value) && testProblem(test) && <small>{testProblem(test)}</small>}
        </div>;
      })}
      <div className="api-row-tools">
        {tests.length < testLimit && <button type="button" className="link api-add" onClick={() => setTests([...tests, tests.some(test => test.from === "status") || shown.includes("status") ? newTest() : { from: "status", path: "", op: "equals", value: "200" }])}><Icon name="plus" size={14}/>Add test</button>}
        {ideas.length > 0 && tests.length + ideas.length <= testLimit && <button type="button" className="link api-add" title="Tests the status and the type of each main value"
          onClick={() => setTests([...tests, ...ideas])}>Write tests from this response</button>}
      </div>
    </section>
    <section><h3>Save values for later requests</h3>
      {captures.map(([pointer, key], i) => {
        const edit = (next: Pair) => setCaptures(captures.map((row, j) => i === j ? next : row));
        return <div className="capture-row" key={i}>
          <input aria-label={"Value to save " + (i + 1)} autoComplete="off" spellCheck={false} maxLength={512} placeholder="customer.id" value={pointer} onChange={e => edit([e.target.value, key])}
            onBlur={() => { if (pointer && toPointer(pointer) !== pointer) edit([toPointer(pointer), key]); }}/>
          <Icon name="arrow" size={14}/>
          <input aria-label={"Save as variable " + (i + 1)} autoComplete="off" spellCheck={false} maxLength={80} placeholder="customer_id" value={key} onChange={e => edit([pointer, e.target.value])}/>
          <button type="button" className="icon-btn" aria-label={"Remove saved value " + (i + 1)} title="Remove" onClick={() => setCaptures(captures.filter((_, j) => i !== j))}><Icon name="close" size={12}/></button>
        </div>;
      })}
      {captures.length < 16 && <button type="button" className="link api-add" onClick={() => setCaptures([...captures, ["", ""]])}><Icon name="plus" size={14}/>Add value</button>}
      <p className="api-note" role="status">{saved || (environment ? "Saved to " + environment + ". Values that look like secrets stay in memory only." : "Choose an environment first. Values are saved there.")}</p>
    </section>
  </div>;
}
