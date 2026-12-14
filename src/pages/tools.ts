import { inventoryTools } from "../inventory/tools";
import { obj } from "../registry";
import { performanceTool } from "./performance";
import { siteTool } from "../sites/definition";
import { inspectPages, inspectionHistory } from "./checks";
import { getPage, listPages } from "./list";
import { EXPECTATIONS, INSPECTORS, PAGE_ORDERS, PAGE_VIEWS } from "./model";
import { recordPages, trackedPages } from "./records";

const text = { type: "string" };
const number = { type: "integer" };
const strings = { type: "array", items: text };
const provider = { ...text, enum: INSPECTORS };
const page = obj({
  url: text, title: text, topic: text, intent: number, expectation: { ...text, enum: EXPECTATIONS },
  canonical: text, evidence: strings, content_hash: text, modified_at: number, revision: number, links: strings,
}, ["url"]);

export const pageTools = [
  performanceTool,
  ...inventoryTools,
  siteTool("record_pages", "Import 1–100 page records from a build, crawl or sitemap. URL-only entries preserve existing records. Structured records completely replace metadata and internal links. Use Unix seconds, SHA-256 and a current revision for edits.",
    recordPages, { pages: { type: "array", items: page }, observed_at: number }, ["pages"], true),
  siteTool("tracked_pages", "Page through the complete supplied inventory, in URL order. Use next as after.",
    trackedPages, { after: text, limit: number }),
  siteTool("list_pages", "Rank URLs by evidence across authorized provider samples, recent changes, AI citations and the submitted inventory. Missing metrics are unknown.",
    listPages, { view: { ...text, enum: PAGE_VIEWS }, order: { ...text, enum: PAGE_ORDERS }, search: text, limit: number, offset: number }),
  siteTool("get_page", "Read one exact site's URL evidence, incoming and outgoing links, related pages, inspection status, changes and search queries. No provider requests.",
    getPage, { url: text }, ["url"]),
  siteTool("inspect_pages", "Check up to 5 exact site URLs with Google or Bing and save the results for today. Provider read quotas apply. No indexing or submission requests.",
    inspectPages, { urls: strings, providers: { type: "array", items: provider } }, ["urls", "providers"], true),
  siteTool("inspection_history", "Read saved daily inspection results for a URL on the currently linked property.",
    inspectionHistory, { url: text, provider, limit: number }, ["url", "provider"]),
];
