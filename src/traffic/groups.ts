import { isRecord, OpError, str } from "../util";
import { LIMIT, type Selection } from "./request";

export interface Group {
  count: number;
  bytes: number;
  status: number;
  path: string;
  hour: string;
  cache: string;
  interval: number | null;
}

const invalid = () => new OpError("Cloudflare returned incomplete or unexpected HTTP analytics for this host. Check zone access and try again.");

function number(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw invalid();
  return value;
}

function count(value: unknown) {
  const n = number(value);
  if (!Number.isSafeInteger(n)) throw invalid();
  return n;
}

function hour(value: unknown, selected: Selection) {
  const date = Date.parse(str(value));
  if (!Number.isFinite(date) || date % 3600000 || date < Date.parse(selected.start) || date >= Date.parse(selected.end)) throw invalid();
  return new Date(date).toISOString().slice(0,13) + ":00";
}

function cacheStatus(value: unknown) {
  const key = str(value).toLowerCase();
  if (!/^[a-z_ -]{0,35}$/.test(key)) throw invalid();
  return key || "unknown";
}

function read(value: unknown, name: string, selected: Selection, host: string): Group {
  if (!isRecord(value) || !isRecord(value.dimensions) || !isRecord(value.sum)) throw invalid();
  const d = value.dimensions;
  if (str(d.clientRequestHTTPHost).toLowerCase() !== host) throw invalid();
  const path = name === "pages" ? str(d.clientRequestPath) : "";
  if (name === "pages" && !selected.paths.includes(path)) throw invalid();
  const interval = isRecord(value.avg) && value.avg.sampleInterval != null ? number(value.avg.sampleInterval) : null;
  return {
    count: count(value.count), bytes: number(value.sum.edgeResponseBytes),
    status: name === "cache" ? 0 : count(d.edgeResponseStatus), path, interval,
    hour: name === "hourly" ? hour(d.datetimeHour,selected) : "",
    cache: name === "cache" ? cacheStatus(d.cacheStatus) : "",
  };
}

export function groups(result: unknown, selected: Selection) {
  const host = new URL(selected.site).hostname;
  if (!isRecord(result)) throw invalid();
  function parse(input: unknown, name: string) {
    if (!Array.isArray(input) || input.length > LIMIT) throw invalid();
    return input.map(value => read(value,name,selected,host));
  }
  const current = parse(result.current,"current");
  const previous = parse(result.previous,"previous");
  if (current.length === LIMIT || previous.length === LIMIT) throw invalid();
  return { current, previous, hourly: parse(result.hourly,"hourly"), cache: parse(result.cache,"cache"),
    pages: selected.paths.length ? parse(result.pages,"pages") : [] };
}
