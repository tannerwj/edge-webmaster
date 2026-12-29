import { isRecord, str } from "../util";
import type { Metrics } from "./model";
import type { Finding } from "./search";

export const LIMITS = { lcp_ms: 2500, inp_ms: 200, cls: 0.1 };
type Metric = keyof typeof LIMITS;
const keys = Object.keys(LIMITS) as Metric[];
export type Device = "Phone" | "Desktop";

export type VitalRow = {
  start: string;
  end: string;
  lcp_ms: number | null;
  inp_ms: number | null;
  cls: number | null;
  assessment: string;
};

function calendar(value: unknown) {
  if (!isRecord(value)) return "";
  const { year, month, day } = value;
  if (typeof year !== "number" || typeof month !== "number" || typeof day !== "number") return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return date.toISOString().slice(0, 10);
}

function p75(metric: unknown, index: number) {
  const field = isRecord(metric) && metric.percentilesTimeseries;
  const values = isRecord(field) && field.p75s;
  if (!Array.isArray(values)) return null;
  const raw = values[index];
  const value = typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function over(row: VitalRow) {
  return keys.filter(k => row[k] !== null && row[k] > LIMITS[k]);
}

export function history(data: unknown): VitalRow[] {
  if (!isRecord(data) || !Array.isArray(data.collectionPeriods) || !isRecord(data.metrics)) return [];
  const metrics = data.metrics;
  return data.collectionPeriods.flatMap((range, i) => {
    if (!isRecord(range)) return [];
    const start = calendar(range.firstDate), end = calendar(range.lastDate);
    if (!start || !end || end < start) return [];
    const row = { start, end, assessment: "", lcp_ms: p75(metrics.largest_contentful_paint, i),
      inp_ms: p75(metrics.interaction_to_next_paint, i), cls: p75(metrics.cumulative_layout_shift, i) };
    row.assessment = over(row).length ? "Above target" : keys.every(k => row[k] !== null) ? "Good" : "Incomplete";
    return [row];
  }).sort((a, b) => a.end.localeCompare(b.end));
}

export function matching(data: unknown, requested: string, device: Device, page: boolean) {
  if (!isRecord(data) || !isRecord(data.key)) return false;
  const target = URL.parse(str(page ? data.key.url : data.key.origin));
  return target?.href === requested && data.key.formFactor === device.toUpperCase();
}

export function alerts(row: VitalRow, previous: VitalRow | undefined, device: Device, url?: string): Finding[] {
  const missed = over(row);
  if (!missed.length) return [];
  const changed = missed.some(k => previous && previous[k] !== null && previous[k] <= LIMITS[k]);
  const evidence = missed.map(k => k.toUpperCase().replace("_MS", "") + " " + row[k] + (k === "cls" ? "" : " ms"));
  return [{
    kind: "vitals_" + device.toLowerCase(), priority: changed ? 85 : 72, url,
    title: device + " visitors exceeded Core Web Vitals targets",
    evidence: "75th percentile for " + row.start + " to " + row.end + " · " + evidence.join(", ") + ".",
    action: "Check the highest-value page templates and actual devices. Compare deployment dates with the full collection window before attributing a slowdown.",
  }];
}

export function flatten(metrics: Metrics, device: Device, row?: VitalRow) {
  for (const k of keys) metrics[device.toLowerCase() + "_" + k] = row?.[k] ?? null;
}
