import { operation, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { providerReader } from "../signals/collect";
import type { DetailRow } from "../signals/model";
import { fieldReport } from "../signals/field-report";
import { siteTool } from "../sites/definition";
import { getSite, type Args } from "../sites/store";
import { choice, integer, sitePage } from "../sites/validate";

const performance = operation(function* (ctx: ToolCtx, args: Args) {
  const { site_url } = yield* getSite(ctx, args);
  if (ctx.grants && !ctx.grants.pagespeed) return yield* fail("This agent needs the website's PageSpeed report grant.");
  const mode = choice(args.mode ?? "field", ["field", "lab"] as const);
  const url = sitePage(args.url, site_url);
  if (new URL(url).search) return yield* fail("Use a public page URL without query parameters.");
  if (mode === "field") return yield* fieldReport(providerReader(ctx, "vitals", site_url), site_url, url,
    integer(args.periods ?? 12, 1, 40, "Collection periods"));
  const read = providerReader(ctx, "speed", site_url);
  const result = yield* read<{ mobile: DetailRow; desktop: DetailRow }>("run", { url, strategy: "both" });
  return { period: "Live PageSpeed test", coverage: "One simulated load per device. Total blocking time is a diagnostic. Use field data for interaction latency.",
    metrics: {}, tables: { Lighthouse: [result.mobile, result.desktop] } };
});

export const performanceTool = siteTool("page_performance",
  "Read CrUX p75 field history for this exact page by phone and desktop with non-overlapping comparisons, or run simulated PageSpeed lab tests. No origin fallback. Two provider reads. No query strings. Field reports require a CrUX key.",
  performance, { url: { type: "string" }, mode: { type: "string", enum: ["lab", "field"] },
    periods: { type: "integer", minimum: 1, maximum: 40 } }, ["url"]);
