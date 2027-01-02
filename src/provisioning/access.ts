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
  return "Open Agent access → Manage websites, add or edit the website and select Manage this site. Reconnect only if this connection lacks write access or uses workspace access." + account +
    " Existing links are preserved. Check sites.readiness before creating anything.";
}

const alternatives = new Map([
  ["gsc_inspect_url", "sites.inspect_pages"], ["gsc_batch_inspect", "sites.inspect_pages"],
  ["bing_get_url_info", "sites.inspect_pages"], ["ga4_run_realtime_report", "sites.realtime"],
]);

export function setupHint(name: string) {
  if (alternatives.has(name)) return name.startsWith("ga4_")
    ? "Use sites.realtime for the matching web stream. Check the GA4 link and report access in sites.readiness."
    : "Use sites.inspect_pages with up to five exact URLs and providers [" + JSON.stringify(name.split("_")[0]) + "]. Saving inspections requires write access. Read saved checks with sites.inspection_history.";
  if (name === publish) return "The owner must explicitly authorize Domain with Cloudflare TXT via Manage this site or Custom access. Otherwise use the proof with separate DNS access.";
  if (steps.has(name)) return setupInstructions(name.split("_")[0]!);
  if (name === submit) return "Choose Manage this site in Agent access → Manage websites to send without review. Otherwise use sites.propose_action.";
  if (sends.includes(name)) return "Check sites.readiness.can_submit and use sites.submit_action when permitted. Otherwise use sites.propose_action for owner review.";
  return "";
}

export function unavailableMethods(tools: ToolDef[], query: string, namespace: string, access = "all") {
  const key = query.trim().toLowerCase().replace(/\(\s*\)$/, "").replaceAll(".", "_");
  if (!key && !namespace) return [];
  const exact = namespace && !key.startsWith(namespace + "_") ? namespace + "_" + key : key;
  const alternative = alternatives.get(exact);
  if (access !== "write" && alternative && !tools.some(t => t.name === exact)) {
    const provider = exact.split("_")[0]!;
    return [{ name: exact, proxy: exact.replace("_", "."), available: false, reason: "unavailable_for_connection",
      required_grant: { scope: "read", mode: "direct", provider }, alternative, instructions: setupHint(exact) }];
  }
  if (access === "read") return [];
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
