import { DAY_MS, dayOffset } from "../signals/period";
import { isRecord, OpError } from "../util";
import { integer, sitePage, textField } from "../sites/validate";
import type { DateRange, Kind, Row } from "./model";

function date(value: unknown) {
  const text = textField(value, "Export date", 10, true);
  if (!/^20\d\d-\d\d-\d\d$/.test(text) || !Number.isFinite(Date.parse(text)) || dayOffset(text,0) !== text)
    throw new OpError("Use a valid date in YYYY-MM-DD format.");
  return text;
}

export function range(input: Record<string, unknown>): DateRange {
  const start_date = date(input.start_date);
  const end_date = date(input.end_date);
  if (start_date > end_date || end_date > new Date().toISOString().slice(0,10) || start_date < dayOffset(end_date,-365))
    throw new OpError("Choose 1–366 days through today in the exported date range.");
  return { start_date, end_date };
}

export function days(period: DateRange) {
  return 1 + (Date.parse(period.end_date) - Date.parse(period.start_date)) / DAY_MS;
}

export function prior(period: DateRange) {
  return { start_date: dayOffset(period.start_date,-days(period)), end_date: dayOffset(period.start_date,-1) };
}

function pageUrl(value: unknown, site: string, property: string) {
  const url = sitePage(value, site);
  if (url.length > 700 || /[?#@]|%40/i.test(url)) throw new OpError("Use public page URLs without queries, email addresses or fragments.");
  const prefix = new URL(property).pathname;
  const path = new URL(url).pathname;
  if (prefix !== path && !path.startsWith(prefix.endsWith("/") ? prefix : prefix + "/"))
    throw new OpError("Page is outside the linked Bing property path.");
  return url;
}

function label(value: unknown, field: string, max: number) {
  const text = textField(value, field, max, true);
  if (/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(text)) throw new OpError("Remove control characters from export labels.");
  return text;
}

function share(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
    throw new OpError("Supply citation share as a fraction from 0 to 1.");
  return value;
}

function query(row: Row, input: Record<string, unknown>, kind: Kind) {
  row.query = label(input.query, "Grounding query", 400);
  if (input.topic != null) row.topic = label(input.topic, "Topic", 180);
  if (input.intent != null) row.intent = label(input.intent, "Intent", 100);
  if (kind === "queries" && input.share != null) row.share = share(input.share);
}

function normalize(value: unknown, kind: Kind, period: DateRange, site: string, property: string) {
  if (!isRecord(value)) throw new OpError("Provide objects with citation counts and the selected dimensions.");
  const row: Row = { citations: integer(value.citations, 0, 1e10, "Citations") };
  if (kind === "daily") {
    row.date = date(value.date);
    if (row.date < period.start_date || row.date > period.end_date) throw new OpError("Date outside this export period.");
    if (value.cited_pages != null) row.cited_pages = integer(value.cited_pages, 0, 1e10, "Cited pages");
  }
  if (kind === "pages" || kind === "pairs") row.page = pageUrl(value.page, site, property);
  if (kind === "queries" || kind === "pairs") query(row,value,kind);
  if (Object.keys(value).some(k => value[k] != null && !Object.hasOwn(row,k))) throw new OpError("Unknown column for this table. Import each view separately.");
  return row;
}

export function rowId(row: Row) {
  return JSON.stringify([row.page,row.query,row.date]);
}

export function rowsFor(value: unknown, kind: Kind, period: DateRange, site: string, property: string): Row[] {
  if (!Array.isArray(value) || !value.length || value.length > 1000) throw new OpError("Supply 1–1,000 export rows.");
  const seen = new Set<string>();
  const rows = value.map((item,index) => {
    try {
      const row = normalize(item,kind,period,site,property);
      const key = rowId(row);
      if (seen.has(key)) throw new OpError("Duplicate row for this view. Export a single date range and dimension.");
      seen.add(key);
      return row;
    } catch (e) {
      if (e instanceof OpError) throw new OpError("Data row " + (index + 1) + " · " + e.message);
      throw e;
    }
  });
  rows.sort((a,b) => b.citations - a.citations || rowId(a).localeCompare(rowId(b)));
  if (kind === "daily") rows.sort((a,b) => String(a.date).localeCompare(String(b.date)));
  return rows;
}
