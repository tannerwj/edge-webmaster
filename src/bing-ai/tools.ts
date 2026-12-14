import { obj } from "../registry";
import { siteTool } from "../sites/definition";
import { KINDS } from "./model";
import { bingAI } from "./report";
import { history, importView } from "./store";

const text = { type: "string" };
const number = { type: "integer" };
const kind = { ...text, enum: KINDS };
const dates = { start_date: text, end_date: text };
const paging = { limit: number, offset: number };
const row = obj({ citations: number, page: text, query: text, date: text, cited_pages: number, topic: text, intent: text,
  share: { type: "number", minimum: 0, maximum: 1 } }, ["citations"]);

export const bingAITools = [
  siteTool("import_bing_ai", "Save one Bing AI Performance export table using the exact Bing property in sites.get_context. Use exact YYYY-MM-DD dates, 1–1,000 rows. Each row needs citations plus page, query, both for pairs, or date for daily. Optional cited_pages on daily, intent and topic on queries or pairs, fractional share on queries. A correction replaces an entire table using its current revision.",
    importView, { ...dates, property: text, kind, rows: { type: "array", items: row }, revision: number }, ["property","start_date","end_date","kind","rows"], true),
  siteTool("bing_ai_history", "List saved Bing AI Performance ranges and latest table revisions. Follow next as offset.", history, paging),
  siteTool("bing_ai_report", "Compare saved Bing citation totals, pages, query-to-page mappings and grounding queries across adjacent equal periods. Omit dates for latest. Filter rows by kind and search. Follow next as offset. Does not query a provider.",
    bingAI, { ...dates, ...paging, kind, search: text }),
];
