import { obj } from "../registry";
import { siteTool } from "../sites/definition";
import { RESULTS, STAGES } from "./model";
import { preview } from "./prepare";
import { getRelease, listReleases } from "./read";
import { recordRelease } from "./store";

const string = { type: "string" };
const flag = { type: "boolean" };
const number = { type: "integer" };
const stage = { ...string, enum: STAGES };
const paging = { limit: number, offset: number };
const filter = { ...paging, outcome: { ...string, enum: RESULTS } };
const page = obj({
  url: { ...string, description: "Public URL or root-relative path. No query or fragment." },
  status: { ...number, description: "Initial HTTP response before following redirects." }, noindex: flag,
  robots_allowed: flag, in_sitemap: flag, has_title: flag, schema_errors: number,
  redirect: { ...string, description: "Location target, or empty if checked and absent." },
  canonical: { ...string, description: "Canonical target, or empty if checked and absent." },
}, ["url"]);
const inputs = {
  ...filter, stage, label: string, observed_at: number, change_id: string, baseline_id: string,
  prefix: { ...string, description: "Directory ending in slash, default /." },
  complete: { ...flag, description: "Only true if every public URL under the prefix was checked. Otherwise omission is unknown." },
  pages: { type: "array", items: page, minItems: 1, maxItems: 200 },
};

export const releaseTools = [
  siteTool("check_release", "Dry-run a proposed or live release against inventory expectations using 1–200 supplied pages. Omit unknown fields. A complete manifest checks missing indexable pages. Compares with baseline_id when supplied. No crawl or writes.",
    preview, inputs, ["pages"]),
  siteTool("record_release", "Save immutable technical evidence for a preview or live release. Use a stable external_id and observation time in Unix seconds. Link live checks to a change_id. No deployment or URL submission.",
    recordRelease, { ...inputs, external_id: string }, ["external_id","pages"], true),
  siteTool("list_releases", "List saved release checks by observation time. Pass next as offset for more.", listReleases, { ...paging, stage }),
  siteTool("get_release", "Get a release check and page results with issue guidance and permitted metrics. Use outcome and next as offset to investigate.",
    getRelease, { ...filter, id: string }, ["id"]),
];
