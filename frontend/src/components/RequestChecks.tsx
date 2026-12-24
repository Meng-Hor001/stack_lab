import { useState } from "react";
import { checkProblem, emptyChecks, evaluateChecks, type Checks } from "../domain/responseChecks";
import type { Pair, Reply } from "../domain/requests";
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
export function RequestChecks({ checks, setChecks, captures, setCaptures, result, environment, saved }: {
  checks: Checks; setChecks: (next: Checks) => void; captures: Pair[]; setCaptures: (next: Pair[]) => void;
  /** Set only while the response belongs to the request as it is now. */
  result?: Reply; environment?: string; saved?: string;
}) {
  const [shown, show] = useState<Kind[]>(() => all.filter(kind => filled(checks, kind)));
  const results = new Map(result ? outcomes(result, checks).map(item => [item.kind, item]) : []);
  const unused = all.filter(kind => !shown.includes(kind));
  const problem = checkProblem(checks);
  const set = (patch: Partial<Checks>) => setChecks({ ...checks, ...patch });
  const input = (key: keyof Checks, label: string, placeholder: string) => <input aria-label={label} autoComplete="off" spellCheck={false} maxLength={512}
    placeholder={placeholder} value={checks[key]} onChange={e => set({ [key]: e.target.value })}/>;
  const blank = (kind: Kind) => kind === "json" ? { pointer: "", expected: "" } : { [kind]: "" };
  return <div className="request-checks">
    <section><h3>Response must match</h3>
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
      {unused.length > 0 && <button type="button" className="link api-add" onClick={() => show([...shown, unused[0]])}><Icon name="plus" size={14}/>Add check</button>}
    </section>
    <section><h3>Save values for later requests</h3>
      {captures.map(([pointer, key], i) => {
        const edit = (next: Pair) => setCaptures(captures.map((row, j) => i === j ? next : row));
        return <div className="capture-row" key={i}>
          <input aria-label={"Value to save " + (i + 1)} autoComplete="off" spellCheck={false} maxLength={512} placeholder="/customer/id" value={pointer} onChange={e => edit([e.target.value, key])}/>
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
