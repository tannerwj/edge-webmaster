import { unavailableMethods } from "./provisioning/access";
import { obj, searchTools, type ToolDef } from "./registry";
import { choice, integer, textField } from "./sites/validate";

export const SEARCH_TOOL = {
  name: "search_tools",
  description: "Discover permitted methods by keyword, full raw name or exact namespace.method. Full results include schemas. Use detail=summary to browse, optionally filter by namespace or access. Use structuredContent.next as offset until null. Empty query lists available methods. OAuth clients can match connection_code to Agent access. Check unavailable for site alternatives and required permissions when searching by namespace or exact name.",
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
  const found = searchTools(visible, query, visible.length);
  const items = found.slice(offset, offset + limit).map(t => entry(t, detail === "full"));
  const next = offset + limit < found.length ? offset + limit : null;
  const unavailable = offset ? [] : unavailableMethods(tools, query, namespace, access);
  const content = [{ type: "text", text: JSON.stringify(items) }];
  if (unavailable.length || connection_code) content.push({ type: "text", text: JSON.stringify({ ...(unavailable.length && { unavailable }), connection_code }) });
  return {
    content,
    structuredContent: { tools: items, total: found.length, next, offset, unavailable, connection_code },
  };
}
