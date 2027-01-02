import { unavailableMethods } from "./provisioning/access";
import { obj, searchTools, type ToolDef } from "./registry";
import { choice, integer, textField } from "./sites/validate";

export const SEARCH_TOOL = {
  name: "search_tools",
  description: "Start with an empty query for common operations first. Search by keyword or exact namespace.method for full schemas. A match marked available=false explains the missing grant or scoped alternative and cannot be called. Use detail=summary to browse, optionally filter by namespace or access. Use structuredContent.next as offset until null. OAuth clients can match connection_code to Agent access.",
  inputSchema: obj({
    query: { type: "string", maxLength: 250 },
    namespace: { type: "string", description: "Optional, e.g. sites or gsc." },
    access: { type: "string", enum: ["read", "write", "all"] },
    detail: { type: "string", enum: ["summary", "full"] },
    offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 50 },
  }),
  annotations: { readOnlyHint: true, destructiveHint: false },
};

const topLevel = new Set(["feedback_submit", "get_playbook"]);
const starters = ["sites_list_sites", "sites_readiness", "sites_check_in", "sites_get_report",
  "sites_inspect_pages", "sites_realtime", "sites_refresh_due", "sites_refresh", "get_playbook"];

export function commonFirst(tools: ToolDef[]) {
  const first = starters.flatMap(name => tools.filter(t => t.name === name));
  return [...first, ...tools.filter(t => !starters.includes(t.name))];
}

function entry(t: ToolDef, full: boolean) {
  return {
    name: t.name,
    proxy: topLevel.has(t.name) ? null : t.namespace + "." + t.name.slice(t.namespace.length + 1),
    description: t.description, write: t.write, destructive: Boolean(t.destructive), paid: t.name === "sites_run_approved",
    ...(full ? { inputSchema: t.inputSchema } : { required: t.inputSchema.required ?? [] }),
  };
}

export function catalogPage(tools: ToolDef[], args: Record<string, unknown>, connection_code?: string) {
  const query = textField(args.query, "Query", 250);
  const namespace = textField(args.namespace, "Namespace", 40);
  const access = choice(args.access ?? "all", ["read", "write", "all"] as const);
  const detail = choice(args.detail ?? "full", ["summary", "full"] as const);
  const offset = integer(args.offset ?? 0, 0, 100000, "Offset");
  const limit = integer(args.limit ?? 20, 1, 50, "Limit");
  const visible = tools.filter(t => (!namespace || namespace === t.namespace) &&
    (access === "all" || t.write === (access === "write")));
  const found = query ? searchTools(visible, query, visible.length) : commonFirst(visible);
  const items = found.slice(offset, offset + limit).map(t => entry(t, detail === "full"));
  const next = offset + limit < found.length ? offset + limit : null;
  const unavailable = offset ? [] : unavailableMethods(tools, query, namespace, access);
  const hints = items.length && (!query || unavailable.length !== 1) ? [] :
    unavailable.map(({ name, proxy, instructions, ...hint }) => ({
      ...hint, requested_method: proxy, raw_method: name, description: "Unavailable for this connection. " + instructions,
    }));
  const content = [{ type: "text", text: JSON.stringify([...hints, ...items]) }];
  if (unavailable.length || connection_code)
    content.push({ type: "text", text: JSON.stringify({ ...(unavailable.length && { unavailable }), connection_code }) });
  return {
    content,
    structuredContent: { tools: items, total: found.length, next, offset, unavailable, connection_code },
  };
}
