import { siteTools } from "./sites/tools";
import { grantTools, type Grants } from "./grants";
import { PACKS } from "./packs";
import { liveTools, packStatuses, type AccessMode, type Env, type ToolDef } from "./registry";

const paid = new Set(["sites_run_approved", "sites_list_approvals"]);

export async function liveToolsFor(env: Env, grants?: Grants | null, mode: AccessMode = "direct"): Promise<ToolDef[]> {
  const packs = grants ? PACKS.filter(p => grants[p.namespace]) : PACKS;
  const services = mode === "site" ? [] : liveTools(await packStatuses(env, packs));
  const workspace = grants || mode !== "direct" ? siteTools.filter(t=>!t.unrestricted) : siteTools;
  const tools = grantTools([...services, ...workspace], grants);
  if (mode === "direct") return tools;
  return tools.filter(tool => tool.namespace === "sites" ? !paid.has(tool.name) : !tool.write)
    .map(tool => ({ ...tool, handler: (ctx, args) => tool.handler({ ...ctx, mode }, args) }));
}
