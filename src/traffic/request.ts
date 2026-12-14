import type { Args } from "../sites/store";
import { integer, sitePage, siteRoot, textField } from "../sites/validate";
import { nowSec, OpError } from "../util";

export interface Window {
  start: string;
  end: string;
  prior: string;
  hours: number;
}

export interface Selection extends Window {
  site: string;
  page: string;
  paths: string[];
}

export function windowFor(args: Args, now = nowSec()): Window {
  const hour = Math.floor(now/3600) * 3600;
  const end = integer(args.until ?? hour,hour - 28*86400,hour,"End (UTC hour)");
  if (end % 3600) throw new OpError("Use the Unix timestamp of a complete UTC hour.");
  const hours = integer(args.hours ?? 24,1,24,"Hours");
  const stamp = (value: number) => new Date(value * 1000).toISOString().replace(".000Z","Z");
  return { end:stamp(end),start:stamp(end - hours*3600),prior:stamp(end - hours*7200),hours };
}

export function publicPath(raw: unknown, site: string) {
  const url = sitePage(raw,site);
  if (url.length > 700 || new URL(url).pathname.startsWith("//") || /[?#@]|%40/i.test(url)) throw new OpError("Choose public HTTPS pages on this host without queries, contact details or fragments.");
  return new URL(url).pathname;
}

export function selectTraffic(site: string, args: Args): Selection {
  const url = textField(args.url,"Page URL",700);
  return { ...windowFor(args), site, page: url ? publicPath(url,site) : "", paths: [] };
}

export function siteInZone(zone: string, hostname: unknown) {
  const host = textField(hostname,"Hostname",253,true).toLowerCase();
  const parent = new URL(siteRoot(zone)).hostname;
  const site = siteRoot(host);
  if (new URL(site).hostname !== host || !(host === parent || host.endsWith("." + parent)))
    throw new OpError("Use an exact hostname inside this zone.");
  return site;
}

export const LIMIT = 1000;

export const trafficFields = {
  hours: { type: "integer", minimum: 1, maximum: 24, description: "Complete UTC hours to include, default 24." },
  until: { type: "integer", description: "Exclusive end as Unix seconds on a UTC hour in the past 28 days. Defaults to the start of this hour." },
  url: { type: "string", description: "Optional public HTTPS page without query or fragment. All query variants are combined." },
};

export function trafficQuery(zone: string, selected: Selection) {
  const filter = {
    clientRequestHTTPHost: new URL(selected.site).hostname,
    requestSource: "eyeball",
    ...(selected.page ? { clientRequestPath: selected.page } : {}),
  };
  const current = { ...filter, datetime_geq: selected.start, datetime_lt: selected.end };
  const previous = { ...filter, datetime_geq: selected.prior, datetime_lt: selected.start };
  const paths = selected.paths.length ? { pages: { ...current, clientRequestPath_in: selected.paths } } : {};
  const fields = "count sum { edgeResponseBytes } avg { sampleInterval }";
  const type = "ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!";
  const group = (name: string, input: string, dimensions: string) =>
    `${name}: httpRequestsAdaptiveGroups(filter:$${input}, limit:${LIMIT}, orderBy:[count_DESC]) {
      dimensions { clientRequestHTTPHost ${dimensions} } ${fields}
    }`;
  const query = `query WebmasterTraffic($current:${type}, $previous:${type}${paths.pages ? ", $pages:" + type : ""}) {
    viewer { zones(filter:{zoneTag: "${zone}"}) {
      ${group("current","current","edgeResponseStatus")}
      ${group("previous","previous","edgeResponseStatus")}
      ${group("hourly","current","datetimeHour edgeResponseStatus")}
      ${group("cache","current","cacheStatus")}
      ${paths.pages ? group("pages","pages","clientRequestPath edgeResponseStatus") : ""}
    } }
  }`;
  return { query, variables: { current, previous, ...paths } };
}
