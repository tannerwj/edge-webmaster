import { withGoogleSession } from "./google";
import { fail, operation, type Steps } from "./effects/program";
import { siteTools } from "./sites/tools";
import { grantTools, type Grants } from "./grants";
import { PACKS } from "./packs";
import { liveTools, packStatuses, type AccessMode, type Env, type ToolDef } from "./registry";
import { websiteTools } from "./website-tools";
import type { Onboarding, SubmissionAccess } from "./sites/model";

const paid = new Set(["sites_run_approved", "sites_list_approvals"]);

export const liveToolsFor = operation(function* (env: Env, grants?: Grants | null, mode: AccessMode = "direct",
  actor?: { id: string; scope?: "read" | "write"; onboarding?: Onboarding; submissions?: SubmissionAccess }): Steps<ToolDef[]> {
  const workspace = grants || mode !== "direct" ? siteTools.filter(t => !t.unrestricted) : siteTools;
  if (mode === "site") {
    if (!actor || grants?.sites?.length !== 1) return yield* fail("Invalid website grant.");
    return yield* websiteTools(env, actor.id, { mode, grants, scope: actor.scope ?? "read",
      onboarding: actor.onboarding, submissions: actor.submissions }, workspace.filter(t => !paid.has(t.name)));
  }
  const packs = grants ? PACKS.filter(p => grants[p.namespace]) : PACKS;
  const services = liveTools(yield* withGoogleSession(env, packStatuses(env, packs)));
  const tools = grantTools([...services, ...workspace], grants);
  if (mode === "direct") return tools;
  return tools.filter(t => t.namespace === "sites" ? !paid.has(t.name) : !t.write).map(tool => ({
    ...tool, handler: (ctx, args) => tool.handler({ ...ctx, mode, grants }, args),
  }));
});
