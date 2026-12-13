import { obj, type ToolDef } from "../registry";

const root = { type: "string", description: "Exact site root, e.g. https://example.com/ (not a provider property)." };

export function siteTool(
  method: string, description: string, handler: ToolDef["handler"],
  fields: Record<string, unknown> = {}, required: string[] = [], write = false,
): ToolDef {
  return { name: "sites_" + method, namespace: "sites", description, handler, write,
    inputSchema: obj({ site_url: root, ...fields }, ["site_url", ...required]) };
}
