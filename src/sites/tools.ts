import { obj, type ToolDef } from "../registry";
import { CHANGE_KINDS, PROVIDERS } from "./model";
import { changesFor, getSite, listChanges, listSites, recordChange, saveSite } from "./store";

const text = { type: "string" };
const strings = { type: "array", items: text };
const number = { type: "integer" };
const root = { ...text, description: "Exact site root, e.g. https://example.com/ (not a provider property)." };

export function siteTool(
  method: string, description: string, handler: ToolDef["handler"],
  fields: Record<string, unknown> = {}, required: string[] = [], write = false,
): ToolDef {
  return { name: "sites_" + method, namespace: "sites", description, handler, write,
    inputSchema: obj({ site_url: root, ...fields }, ["site_url", ...required]) };
}

const profile = obj({
  audience: text, offering: text, market: text, goal: text,
  topics: strings, aliases: strings, competitors: strings, facts: strings,
});
const properties = obj(Object.fromEntries(PROVIDERS.map(ns => [ns, text])));

export const siteTools: ToolDef[] = [
  {
    name: "sites_list_sites", namespace: "sites", write: false,
    description: "List saved websites and permitted provider mappings. Use next as after to continue.",
    inputSchema: obj({ after: text, limit: number }), handler: listSites,
  },
  siteTool("get_context", "Read a site's profile, competitors, authorized properties, revision and latest changes.",
    async (ctx, args) => {
      const site = await getSite(ctx, args);
      return { ...site, changes: await changesFor(ctx, site.site_url, 5) };
    }),
  siteTool("save_site", "Create a website or replace its full profile using the current revision. Only unrestricted writers can replace property links. Omit properties to preserve them.",
    saveSite, { name: text, profile, properties, revision: number }, ["name", "profile"], true),
  siteTool("list_changes", "Read recent deployments, content changes and notes. since is Unix seconds.",
    listChanges, { since: number, limit: number }),
  siteTool("record_change", "Record a completed deployment, content edit or other change. Use external_id for idempotency, such as a release ID. Times are Unix seconds.",
    recordChange, { title: text, kind: { ...text, enum: CHANGE_KINDS }, urls: strings, notes: text, occurred_at: number, external_id: text }, ["title"], true),
];
