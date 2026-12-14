import { useMemo, useState } from "react";
import { range, rowsFor } from "../../../src/bing-ai/input";
import { KINDS, VIEWS, type DateRange, type ExportPeriod, type Import, type Kind } from "../../../src/bing-ai/model";
import { reason, workspace } from "../sites/client";
import { DataTable, pretty } from "../sites/Numbers";
import { quantity, useAction } from "../sites/shared";
import { columns, records, required, suggest, table, type Mapping, type Table } from "./csv";

function mapped(data: Table, kind: Kind, manual: Mapping, order: string, site: string, property: string, dates: DateRange) {
  const mapping = { ...suggest(data.headers, kind), ...manual };
  try {
    const input = records(data,kind,mapping,order);
    const rows = rowsFor(input,kind,range({ ...dates }),site,property);
    if (new TextEncoder().encode(JSON.stringify(rows)).length > 245000) throw new Error("Use a smaller export. The mapped rows exceed 245 KB.");
    return { mapping, rows };
  } catch (error) { return { mapping, error: reason(error) }; }
}

interface Props {
  site: string;
  property: string;
  periods: ExportPeriod[];
  selected?: DateRange;
  done: (item: Import, created: boolean) => void;
}

export function ImportForm({ site, property, periods, selected, done }: Props) {
  const [kind, choose] = useState<Kind>("pages");
  const [from, start] = useState(selected?.start_date ?? "");
  const [to, end] = useState(selected?.end_date ?? "");
  const [order, format] = useState("iso");
  const [data, set] = useState<Table>();
  const [raw, edit] = useState("");
  const [error, warn] = useState("");
  const [manual, map] = useState<Mapping>({});
  const [replace, authorize] = useState("");
  const save = useAction();
  const preview = useMemo(() => data && mapped(data,kind,manual,order,site,property,{ start_date: from, end_date: to }),
    [data,kind,manual,order,site,property,from,to]);
  const prior = periods.find(p => p.start_date === from && p.end_date === to)?.imports.find(t => t.kind === kind);
  function load(text: string) {
    map({});
    authorize("");
    edit(text);
    warn("");
    try { set(text.trim() ? table(text) : undefined); }
    catch (err) { set(undefined); warn(reason(err)); }
  }
  async function file(input?: File) {
    if (!input) return;
    try {
      if (input.size > 500000) throw new Error("Choose a CSV or TSV file smaller than 500 KB.");
      load(await input.text());
    } catch (err) { load(""); warn(reason(err)); }
  }
  const submit = save.submit(async () => {
    if (!preview?.rows || (prior && replace !== prior.id)) return;
    const result = await workspace<{ created: boolean; table: Import }>("import_bing_ai", {
      site_url: site, property, start_date: from, end_date: to, kind, rows: preview.rows, revision: prior?.revision ?? 0,
    });
    done(result.table, result.created);
  });
  return <section className="card">
    <h2>Import a Bing export</h2>
    <p>Export one table from <a href="https://www.bing.com/webmasters/" target="_blank" rel="noreferrer">Bing Webmaster Tools</a> for <strong>{property}</strong>. Keep the same dates and filters when adding other views.</p>
    <p className="small muted">Files are parsed in this browser. Only the mapped aggregate fields are sent when you save. Remove personal data and private URLs first.</p>
    <form onSubmit={submit}>
      <fieldset disabled={save.busy} className="release-fields">
        <div className="site-fields">
          <label>Export view<select value={kind} onChange={e => { choose(e.target.value as Kind); map({}); authorize(""); }}>
            {KINDS.map(k => <option key={k} value={k}>{VIEWS[k]}</option>)}
          </select></label>
          <label>CSV or TSV file<input type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={e => void file(e.target.files?.[0])} /></label>
          <label>Start date<input type="date" required value={from} onChange={e => { start(e.target.value); authorize(""); }} /></label>
          <label>End date<input type="date" required value={to} onChange={e => { end(e.target.value); authorize(""); }} /></label>
        </div>
        <label>Paste table with headers<textarea rows={4} spellCheck={false} value={raw} maxLength={400000}
          onChange={e => load(e.target.value)} placeholder={columns[kind].map(pretty).join(",")} /></label>
        {kind === "daily" && <label>Date format in file<select value={order} onChange={e => { format(e.target.value); authorize(""); }}>
          <option value="iso">YYYY-MM-DD</option><option value="mdy">M/D/YYYY</option><option value="dmy">D/M/YYYY</option>
        </select></label>}
        {data && preview && <>
          <h3>Map columns</h3>
          <div className="site-fields">{columns[kind].map(k => <label key={k}>{pretty(k)}{required(k) ? " · required" : ""}
            <select value={preview.mapping[k] ?? -1} onChange={e => { map({ ...manual, [k]: Number(e.target.value) }); authorize(""); }}>
              <option value={-1}>{required(k) ? "Choose column" : "Skip"}</option>
              {data.headers.map((h,i) => <option key={i} value={i}>{i+1} · {h.slice(0,100)}</option>)}
            </select>
          </label>)}</div>
          {preview.rows && <>
            <h3>Preview · {quantity(preview.rows.length,"row")}</h3>
            <DataTable rows={preview.rows.slice(0,5)} />
            {prior && <label className="inline-check"><input type="checkbox" checked={replace === prior.id} onChange={e => authorize(e.target.checked ? prior.id : "")} />
              Replace this table’s revision {prior.revision} for the entire period</label>}
          </>}
        </>}
        {(error || preview?.error) && <p role="alert" className="result-bad">{error || preview?.error}</p>}
        <button disabled={!preview?.rows || !!prior && replace !== prior.id || save.busy}>Save Bing table</button>
        {save.status}
      </fieldset>
    </form>
  </section>;
}
