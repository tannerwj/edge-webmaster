import type { Kind } from "../../../src/bing-ai/model";

const aliases = {
  citations: ["citations","citationcount","totalcitations","numberofcitations","citationscount"],
  page: ["page","pageurl","url","citedurl","citedpage","pages"],
  query: ["groundingquery","groundingqueries","query","queries"],
  date: ["date","day"], cited_pages: ["citedpages","pagescited","uniquepages","uniquecitedpages"],
  intent: ["intent","queryintent","intents"], topic: ["topic","topics"], share: ["citationshare","share"],
};

export type Field = keyof typeof aliases;
export type Mapping = Partial<Record<Field, number>>;
export interface Table { headers: string[]; rows: string[][] }
export const columns: Record<Kind, Field[]> = {
  pages: ["page","citations"], queries: ["query","citations","topic","intent","share"],
  pairs: ["query","page","citations","topic","intent"], daily: ["date","citations","cited_pages"],
};
export const required = (field: Field) => ["page","query","citations","date"].includes(field);

function delimiter(text: string) {
  const first = text.split("\n",1)[0] ?? "";
  const options = [",","\t",";"];
  return options.sort((a,b) => first.split(b).length - first.split(a).length)[0]!;
}

function parse(text: string, sep: string) {
  const rows: string[][] = [];
  let fields: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i+1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === sep || c === "\n") {
      fields.push(value.trim());
      closed = false;
      value = "";
      if (fields.length > 60) throw new Error("Use an export with at most 60 columns.");
      if (c === "\n") {
        if (fields.some(Boolean)) rows.push(fields);
        fields = [];
      }
    } else if (c === '"' && !value && !closed) quoted = true;
    else if (c === '"' || (closed && c.trim())) throw new Error("Check quotes and column separators.");
    else value += c;
  }
  if (quoted) throw new Error("Check the last quoted cell.");
  return rows;
}

export function table(input: string): Table {
  if (input.length > 400000) throw new Error("Select a smaller export of up to 1,000 rows.");
  const raw = input.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").replace(/\n+$/,"");
  const [headers,...rows] = parse(raw + "\n",delimiter(raw));
  if (!headers || headers.length < 2 || !rows.length || rows.length > 1000)
    throw new Error("Include a header and 1–1,000 rows of comma, semicolon or tab-separated data.");
  const bad = rows.findIndex(row => row.length !== headers.length);
  if (bad !== -1) throw new Error("Column count differs from the header on data row " + (bad+1) + ".");
  return { headers, rows };
}

export function suggest(headers: string[], kind: Kind) {
  const mapped: Mapping = {};
  for (const field of columns[kind]) {
    const ids = headers.map((h,i) => aliases[field].includes(h.toLowerCase().replace(/[^a-z]/g,"")) ? i : -1).filter(i => i >= 0);
    if (ids.length === 1) mapped[field] = ids[0];
  }
  return mapped;
}

function value(field: Field, raw: string, order: string) {
  if (field === "citations" || field === "cited_pages") {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) throw new Error("Use whole counts.");
    return Number(raw.replaceAll(",",""));
  }
  if (field === "share") {
    if (!/^\d+(?:\.\d+)?\s*%?$/.test(raw)) throw new Error("Use a percentage or fraction for share.");
    const amount = Number.parseFloat(raw) / (raw.endsWith("%") ? 100 : 1);
    if (amount > 1) throw new Error("Use an explicit % for percentages.");
    return amount;
  }
  if (field === "date" && order !== "iso") {
    const match = raw.match(/^(\d\d?)[./-](\d\d?)[./-](\d{4})$/);
    if (!match) throw new Error("Check your date format.");
    return [match[3], match[order === "mdy" ? 1 : 2]!.padStart(2,"0"),match[order === "mdy" ? 2 : 1]!.padStart(2,"0")].join("-");
  }
  return raw;
}

export function records(data: Table, kind: Kind, mapping: Mapping, order: string) {
  const fields = columns[kind].filter(field => (mapping[field] ?? -1) >= 0);
  if (columns[kind].some(k => required(k) && !fields.includes(k))) throw new Error("Map all required fields.");
  if (new Set(fields.map(k => mapping[k])).size !== fields.length) throw new Error("Map each column once.");
  return data.rows.map((row,i) => {
    const result: Record<string, string | number> = {};
    for (const field of fields) {
      const raw = row[mapping[field]!]!;
      if (!raw && !required(field)) continue;
      try { result[field] = value(field, raw, order); }
      catch (error) { throw new Error("Data row " + (i+1) + " · " + (error instanceof Error ? error.message : "Check this field.")); }
    }
    return result;
  });
}
