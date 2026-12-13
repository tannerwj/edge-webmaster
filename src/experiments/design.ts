import { dayOffset } from "../signals/period";
import type { Site } from "../sites/model";
import { choice, integer, sitePage, textField } from "../sites/validate";
import { OpError } from "../util";
import { METRICS, METRIC_SOURCES, points, type Plan, type Windows } from "./model";

type Fields = Record<string, unknown>;

export function localDay(time: number, zone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric", month: "2-digit", day: "2-digit", timeZone: zone,
    }).format(new Date(time * 1000));
  } catch {
    throw new OpError("Enter a valid reporting time zone, such as America/Denver.");
  }
}

function timeZone(source: Plan["source"], value: unknown) {
  if (source === "visibility") return "UTC";
  if (source !== "analytics") return "America/Los_Angeles";
  const zone = textField(value, "GA4 property time zone", 100, true);
  localDay(0, zone);
  return zone;
}

function urlsFor(site: Site, args: Fields, source: Plan["source"]) {
  if (source === "visibility" && (args.url || args.control_url)) throw new OpError("Use question filters for AI answers.");
  const url = args.url ? sitePage(args.url, site.site_url) : "";
  const control_url = args.control_url ? sitePage(args.control_url, site.site_url) : "";
  if (control_url && (!url || url === control_url)) throw new OpError("Use two different site pages for a comparison.");
  if (source === "analytics" && [url, control_url].some(v => v && new URL(v).search))
    throw new OpError("GA4 landing pages use paths without query strings.");
  const property = site.properties.gsc;
  if ((source === "search" || source === "google_ai") && property && !property.startsWith("sc-domain:") &&
      [url, control_url].some(v => v && !v.startsWith(property))) throw new OpError("Choose pages in the linked Search Console prefix.");
  return { url, control_url };
}

function answerFilters(args: Fields) {
  const out: Plan["filters"] = {};
  for (const key of ["prompt_id", "topic", "market", "engine", "model"] as const) {
    const value = textField(args[key], key, 150);
    if (value) out[key] = value;
  }
  if (args.channel) out.channel = choice(args.channel, ["api", "import"]);
  return out;
}

export function design(site: Site, args: Fields): Plan {
  const source = choice(args.source, METRIC_SOURCES);
  const metric = choice(args.metric, METRICS[source]);
  const minimum = args.minimum_change;
  if (typeof minimum !== "number" || minimum <= 0 || !Number.isFinite(minimum) || minimum > (points(metric) ? 100 : 1e12))
    throw new OpError("Set a positive minimum change. Use percentage points for rates, up to 100.");
  const brand = source === "visibility" ? site.name : "";
  return {
    title: textField(args.title, "Title", 160, true),
    hypothesis: textField(args.hypothesis, "Hypothesis", 1000, true),
    source, metric, minimum_change: minimum, direction: choice(args.direction ?? "increase", ["increase", "decrease"] as const),
    days: integer(args.days ?? 28, 1, 90, "Days per period"),
    ...urlsFor(site, args, source),
    time_zone: timeZone(source, args.time_zone), filters: source === "visibility" ? answerFilters(args) : {}, brand,
  };
}

export function experimentWindows(plan: Plan, created: number, launch: number): Windows {
  const day = localDay(launch, plan.time_zone);
  const end = dayOffset(day, plan.days);
  return {
    launch_day: day, due_on: dayOffset(end, plan.source === "visibility" ? 1 : 3),
    before: { start_date: dayOffset(day, -plan.days), end_date: dayOffset(day, -1) },
    after: { start_date: dayOffset(day, 1), end_date: end }, retrospective: created > launch,
  };
}
