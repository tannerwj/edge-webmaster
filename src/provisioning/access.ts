import { OPERATIONS } from "../actions/model";
import type { ToolDef } from "../registry";

export const steps = new Set([
  "gsc_add_site", "gsc_get_verification_proof", "gsc_verify_site", "bing_add_site", "bing_verify_site",
  "ga4_create_property", "ga4_create_web_stream", "indexnow_prepare_site", "indexnow_verify_site",
]);

const publish = "gsc_publish_verification_txt";
const submit = "sites_submit_action";
const sends = Object.keys(OPERATIONS);

export function setupInstructions(provider: string) {
  const account = provider === "ga4" ?
    " Select the parent Google Analytics account by name and ID. If it is missing, open Connections → Google Analytics 4 → Test connection and check Analytics Admin access and analytics.edit." : "";
  return "Reconnect with a one-website write grant. Select the website and Manage this site." + account +
    " Existing links are preserved. Check sites.readiness before creating anything.";
}

export function setupHint(name: string) {
  if (name === publish) return "The owner must explicitly authorize Domain with Cloudflare TXT via Manage this site or Custom access. Otherwise use the proof with separate DNS access.";
  if (steps.has(name)) return setupInstructions(name.split("_")[0]!);
  if (name === submit) return "Reconnect for this website with Manage this site to send without review. Otherwise use sites.propose_action.";
  if (sends.includes(name)) return "Check sites.readiness.can_submit and use sites.submit_action when permitted. Otherwise use sites.propose_action for owner review.";
  return "";
}

export function unavailableMethods(tools: ToolDef[], query: string, namespace: string) {
  const key = query.trim().toLowerCase().replace(/\(\s*\)$/, "").replaceAll(".", "_");
  if (!key && !namespace) return [];
  return [...steps, publish, submit, ...sends].flatMap(name => {
    const provider = name.split("_")[0]!;
    if (namespace && namespace !== provider) return [];
    if (key && key !== name && key !== provider && (!namespace || provider + "_" + key !== name)) return [];
    if (tools.some(t => t.name === name)) return [];
    const raw = sends.includes(name);
    const grant = raw ? { mode: "direct", provider } : name === submit ? { submissions: ["sitemaps", "all"] } :
      { onboarding: provider, ...(provider === "ga4" && { parent_account_required: true }),
        ...(name === publish && { gsc: "domain_cloudflare" }) };
    return [{ name, proxy: name.replace("_", "."), available: false, ...(raw ? { alternative: "sites.submit_action" } : { owner_action_required: true }),
      reason: "unavailable_for_connection", required_grant: { scope: "write", mode: "site", ...grant }, instructions: setupHint(name) }];
  });
}
