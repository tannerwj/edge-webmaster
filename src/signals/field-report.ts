import * as Effect from "effect/Effect";
import { operation, program, fail, type Program, type Steps } from "../effects/program";
import { OpError } from "../util";
import type { DetailRow, Metrics, ReportData } from "./model";
import type { Finding } from "./search";
import { alerts, flatten, history, matching, type Device } from "./vitals";

type Read = <T>(name: string, args?: Record<string, unknown>) => Program<T>;

function readDevice(read: Read, request: string, device: Device, page: boolean, periods: number) {
  return Effect.catch(program(function* () {
    const target = page ? { url: request } : { origin: new URL(request).origin };
    const data = yield* read("crux_history", { ...target, periods, form_factor: device.toUpperCase() });
    if (!matching(data, request, device, page)) return yield* fail("CrUX returned another target or device.");
    const rows = history(data);
    if (!rows.length) return yield* fail("CrUX returned no usable collection periods.");
    return { device, rows, error: null };
  }), error => Effect.succeed({ device, rows: [], error: error instanceof OpError ? error.message.slice(0, 180) : "CrUX unavailable." }));
}

export const fieldReport = operation(function* (read: Read, site: string, url?: string, periods: number = 12): Steps<ReportData> {
  const results = yield* Effect.forEach(["Phone", "Desktop"] as const,
    device => readDevice(read, url ?? site, device, !!url, periods), { concurrency: 2 });
  const metrics: Metrics = {}, previous: Metrics = {};
  const findings: Finding[] = [], tables: Record<string, DetailRow[]> = {};
  const windows = new Set<string>();
  const messages: string[] = [];
  for (const { device, rows, error } of results) {
    const last = rows.at(-1);
    if (!last) { messages.push(device + " · " + error); continue; }
    const before = [...rows].reverse().find(row => row.end < last.start &&
      Date.parse(row.end) - Date.parse(row.start) === Date.parse(last.end) - Date.parse(last.start));
    flatten(metrics, device, last);
    flatten(previous, device, before);
    windows.add(last.start + " – " + last.end);
    if (before) messages.push(device + " prior " + before.start + " – " + before.end + ".");
    findings.push(...alerts(last, before, device, url));
    tables[device] = rows.reverse();
  }
  if (!windows.size) return yield* fail(messages.join(" "));
  return { metrics, previous, tables, findings, period: Array.from(windows).join(" / "),
    coverage: "CrUX for " + (url ? "page " + url : "origin " + site) + ". Weekly windows overlap. Comparisons use separate equal-length windows. Good requires all three p75 targets. Missing readings are unknown. " + messages.join(" ") };
});
