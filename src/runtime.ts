import { withGoogleSession } from "./google";
import { operation, type Steps } from "./effects/program";
import { siteTools } from "./sites/tools";
import { grantTools, type Grants } from "./grants";
import { PACKS } from "./packs";
import { liveTools, packStatuses, type AccessMode, type Env, type ToolDef } from "./registry";
import type { Onboarding } from "./sites/model";
import { setupGrants } from "./provisioning/state";
import { onboardingTools } from "./provisioning/tools";

const paid = new Set(["sites_run_approved", "sites_list_approvals"]);

export const liveToolsFor = operation(function* (env: Env, pins?: Grants | null, mode: AccessMode = "direct",
  actor?: { id: string; onboarding?: Onboarding }): Steps<ToolDef[]> {
  const onboarding = mode === "site" && pins?.sites?.length === 1 ? actor?.onboarding : undefined;
  const grants = onboarding ? yield* setupGrants(env, actor!.id, pins!, onboarding) : pins;
  const packs = grants ? PACKS.filter(p => grants[p.namespace]) : PACKS;
  const services = mode === "site" ? [] : liveTools(yield* withGoogleSession(env, packStatuses(env, packs)));
  const workspace = grants || mode !== "direct" ? siteTools.filter(t=>!t.unrestricted) : siteTools;
  const tools = grantTools([...services, ...workspace], grants);
  if (mode === "direct") return tools;
  const limited = tools.filter(tool => tool.namespace === "sites" ? !paid.has(tool.name) : !tool.write);
  if (onboarding) limited.push(...onboardingTools(onboarding));
  return limited.map(tool => ({
    ...tool, handler: (ctx, args) => tool.handler({ ...ctx, mode, grants, onboarding }, args),
  }));
});
