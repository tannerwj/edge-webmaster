import { realtime } from "../packs/ga4";
import { operation, fail } from "../effects/program";
import { applySetup,planSetup } from "../onboarding/setup";
import { inboxTool } from "../inbox/read";
import { logTools } from "../logs/tools";
import { sitemapTools } from "../sitemaps/tools";
import { navigationTools } from "../navigation/tools";
import { httpTool } from "../traffic/tools";
import { coverageTools } from "../coverage/tools";
import { bingAITools } from "../bing-ai/tools";
import { releaseTools } from "../releases/tools";
import { taskTools } from "../tasks/tools";
import { checkInTool } from "./check-in";
import { actionTools } from "../actions/tools";
import { evidenceTools } from "../evidence/tools";
import { studyTools } from "../studies/tools";
import { experimentTools } from "../experiments/tools";
import { pageTools } from "../pages/tools";
import { portfolioTool } from "../signals/portfolio";
import { watchTools } from "../signals/watches";
import { visibilityTools } from "../visibility/tools";
import { readinessTool } from "./readiness";
import { discoveryTool } from "./discover";
import { siteTool } from "./definition";
import { SOURCES, REVIEW_STATES } from "../signals/model";
import { brief, opportunity, reviewFinding } from "../signals/brief";
import { getReport, refreshReports, reportHistory } from "../signals/store";
import { obj, type ToolDef } from "../registry";
import { CHANGE_KINDS, PROVIDERS, QUESTION_STYLES } from "./model";
import { changesFor, getChange, getSite, listChanges, listSites, recordChange, saveSite } from "./store";

const text = { type: "string" };
const strings = { type: "array", items: text };
const source = { type: "string", enum: Object.keys(SOURCES) };
const number = { type: "integer" };
const profile = obj({
  question_style: { type: "string", enum: QUESTION_STYLES }, audience: text, offering: text, market: text, goal: text,
  topics: strings, aliases: strings, competitors: strings, facts: strings,
});
const properties = obj(Object.fromEntries(PROVIDERS.map(ns => [ns, text])));

const setupSites={type:"array",minItems:1,maxItems:20,items:obj({
  name:text,site_url:text,profile,properties:obj({gsc:text,ga4:text,bing:text,indexnow:text,cloudflare:text}),pages:strings,
  questions:{type:"array",items:{oneOf:[text,obj({question:text,topic:text,language:text,market:text,intent:number},["question"])]}},
},["name","site_url"])};

export const siteTools: ToolDef[] = [
  {
    name:"sites_plan_setup",namespace:"sites",unrestricted:true,write:false,handler:planSetup,
    description:"Preview adding 1–20 websites, briefs, optional property IDs, public pages and buyer questions. Unrestricted connections only. No keys or passwords. No provider calls. Already saved hosts are skipped.",
    inputSchema:obj({sites:setupSites},["sites"]),
  },
  {
    name:"sites_apply_setup",namespace:"sites",unrestricted:true,write:true,handler:applySetup,
    description:"Add new sites atomically with plan_setup's original sites, version and confirm=true after explicit owner review. No changes to existing sites, no external calls. Existing grants may apply.",
    inputSchema:obj({sites:setupSites,version:text,confirm:{type:"boolean"}},["sites","version","confirm"]),
  },
  ...visibilityTools,
  inboxTool,
  portfolioTool,
  checkInTool,
  discoveryTool,
  readinessTool,
  ...pageTools,
  ...navigationTools,
  ...logTools,
  ...sitemapTools,
  ...experimentTools,
  ...studyTools,
  ...evidenceTools,
  ...actionTools,
  ...taskTools,
  ...releaseTools,
  ...bingAITools,
  ...coverageTools,
  httpTool,
  ...watchTools,
  {
    name: "sites_list_sites", namespace: "sites", write: false,
    description: "List saved websites and permitted provider mappings. Website grants include access (read or write) per host. Check sites.readiness for allowed operations. Use next as after to continue.",
    inputSchema: obj({ after: text, limit: number }), handler: listSites,
  },
  siteTool("get_opportunity","Get a finding by id with its latest accessible source summary, review, revision and any linked task. Older findings can leave the current brief.",
    opportunity,{id:text},["id"]),
  siteTool("get_brief", "Read latest saved source summaries and ranked opportunities. Only returns evidence for the site's current mapping and your provider grants.",
    brief, { include_reviewed: { type: "boolean" }, limit: number }),
  siteTool("realtime", "Check 30 minutes of GA4 events for the matching web stream (may include other hosts). If quiet, query up to 90 days for the last reported minute on this exact host and stream. No data is inconclusive. Saves nothing.",
    operation(function* (ctx, args) {
      const site = yield* getSite(ctx, args);
      if (!site.properties.ga4) return yield* fail("Link GA4 and grant access for this website. Check sites.readiness.");
      return yield* realtime(ctx.env, site.properties.ga4, site.site_url);
    })),
  siteTool("refresh", "Collect and save selected reports. Read-only at providers, one snapshot per UTC day per source. Inspect results for individual failures.",
    refreshReports, { sources: { type: "array", items: source } }, ["sources"], true),
  siteTool("report_history", "List saved daily snapshots, newest first. Use before (YYYY-MM-DD) for earlier dates.",
    reportHistory, { source, before: text, limit: number }, ["source"]),
  siteTool("get_report", "Read a saved snapshot or the latest for this source. Use table, offset and limit to page through inventory.",
    getReport, { source, id: text, table: text, offset: number, limit: number }, ["source"]),
  siteTool("review_opportunity", "Track an opportunity using its id and current revision from get_brief. No site or provider changes.",
    reviewFinding, { id: text, revision: number, note: text, status: { ...text, enum: REVIEW_STATES } }, ["id", "revision", "status"], true),
  siteTool("get_context", "Read a site's profile, competitors, authorized properties, revision and latest changes.",
    operation(function* (ctx, args) {
      const site = yield* getSite(ctx, args);
      return { ...site, changes: yield* changesFor(ctx, site.site_url, 5) };
    })),
  siteTool("save_site", "Create a website or replace its full profile using the current revision. Only unrestricted writers can replace property links. Omit properties to preserve them.",
    saveSite, { name: text, profile, properties, revision: number }, ["name", "profile"], true),
  siteTool("get_change", "Read a specific change and its public URLs by ID.", getChange, { id: text }, ["id"]),
  siteTool("list_changes", "Read recent deployments, content changes and notes. since is Unix seconds.",
    listChanges, { since: number, limit: number }),
  siteTool("record_change", "Record a completed deployment, content edit or other change. Use external_id for idempotency, such as a release ID. Times are Unix seconds.",
    recordChange, { title: text, kind: { ...text, enum: CHANGE_KINDS }, urls: strings, notes: text, occurred_at: number, external_id: text }, ["title"], true),
];
