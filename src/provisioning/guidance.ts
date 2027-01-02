import type { Provider } from "../sites/model";
import { indexWarning } from "../packs/indexnow";
import { setupInstructions } from "./access";
import type { ToolCtx } from "../registry";
import type { Guidance, Integration } from "../sites/discovery-model";
import type { Progress, Service } from "./state";

function owner(reason: string, instructions: string, path: string, scopes?: string[]): Guidance {
  return { owner_action_required: true, reason, instructions, path, scopes };
}

function connect({ provider, connection }: Pick<Integration, "provider" | "connection">) {
  const path = "/connections/" + connection;
  if (provider === "cloudflare") return owner("connection_required",
    "Cloudflare dashboard → My Profile → API Tokens → Create Token. Limit Zone Resources to this zone. Save the token in Connections → Cloudflare AI Crawl Control and test it. For Google TXT publishing add DNS Write only on the exact approved zone, or use separate DNS access.",
    path, ["Zone Read", "Analytics Read", "Bot Management Read"]);
  if (provider === "clarity") return owner("connection_required",
    "As a Clarity project admin open Settings → Data Export → Generate new API token. In Connections → Microsoft Clarity select the site and save the project ID and export token.", path, ["Project admin"]);
  if (provider === "bing") return owner("connection_required",
    "Bing Webmaster Tools → Settings → API access → API key. Save it in Connections → Bing Webmaster Tools and test the connection.", path);
  return owner("connection_required",
    "Enable Search Console, Site Verification, Analytics Admin and Analytics Data APIs in the Google Cloud project. In Connections sign in to Google again and allow the required scopes. Check access on the connected identity.",
    path, provider === "ga4" ? ["analytics.edit", "analytics.readonly"] : ["webmasters", "siteverification.verify_only"]);
}

function resumeId(provider: Service, row?: Progress) {
  if (!row) return;
  return (provider === "ga4" && row.property ? row.stream_external_id : row.external_id) ?? undefined;
}

function next(site: string, provider: Service, ctx: ToolCtx, row?: Progress): Guidance {
  const common = { owner_action_required: false, reason: row?.state ?? "start", site_url: site,
    external_id: resumeId(provider, row) };
  if (row?.state === "retired" || row?.state === "uncertain")
    return owner(row.state, "Check the provider and site mapping before authorizing another setup. Do not repeat a creation with an uncertain outcome.", "/tokens");
  if (provider === "ga4") {
    const account_id = ctx.onboarding!.ga4!;
    if (row?.state === "creating" || row?.state === "streaming")
      return { ...common, instructions: "Creation is in progress or interrupted. Recheck readiness, then have the owner check Analytics Admin if unchanged." };
    if (row?.property) return { ...common, account_id, property_id: row.property, method: "ga4.create_web_stream",
      instructions: "Use this property's ID and the exact site root. Return the measurement ID. Tracking requires separate site authorization." };
    return { ...common, account_id, method: "ga4.create_property", instructions: "Use this exact site_url, the approved account, display name, IANA time zone, currency code and a stable external_id." };
  }
  const domain = provider === "gsc" && ctx.onboarding?.gsc !== "prefix";
  if (domain && ctx.onboarding?.gsc === "domain_cloudflare")
    return { ...common, site_url: "sc-domain:" + new URL(site).hostname, scopes: ["Zone Read", "DNS Write"],
      method: row ? "gsc.verify_site" : "gsc.get_verification_proof",
      dns: { zone: "unchecked", records_read: "unchecked", write: "unverified" },
      instructions: "If the TXT is already published, verify it. Otherwise use gsc.get_verification_proof with separate authorized DNS access. Reuse the same external_id for both methods, even after a failed publish." };
  const proof = { bing: "Bing homepage meta tag", gsc: domain ? "DNS TXT record" : "public verification file", indexnow: "IndexNow key file" }[provider];
  const prepare = { gsc: "gsc.get_verification_proof", bing: "bing.add_site", indexnow: "indexnow.prepare_site" }[provider];
  return { ...common, site_url: domain ? "sc-domain:" + new URL(site).hostname : site,
    method: row ? provider + ".verify_site" : prepare,
    instructions: (provider === "indexnow" ? indexWarning + " " : "") + "Use " + prepare + " for the " + proof + ". Publish it through authorized DNS or deployment tools before verification. Keep proof values out of logs." };
}

// Give site grants instructions without revealing other account connections.
export function otherConnections(integrations: Integration[]) {
  const steps: Partial<Record<Provider, Guidance>> = {};
  for (const provider of ["gsc", "ga4", "bing", "indexnow"] as const) {
    if (!integrations.some(item => item.provider === provider))
      steps[provider] = owner("outside_grant", setupInstructions(provider), "/tokens");
  }
  for (const provider of ["cloudflare", "clarity"] as const) {
    if (integrations.some(item => item.provider === provider)) continue;
    const connection = provider === "cloudflare" ? "cloudflare-ai-crawl" : "microsoft-clarity";
    const step = connect({ provider, connection });
    steps[provider] = { ...step, reason: "outside_grant",
      instructions: "Optional report access only. " + (provider === "cloudflare" ? "Google TXT permission is separate. See the GSC setup. " : "") +
        "Ask the owner to confirm the site link and report permission. If a connection is needed, follow these steps. " + step.instructions };
  }
  return steps;
}

function missingIndexNow(site: string, item: Integration) {
  if (item.property)
    return owner("connection_required", "The linked IndexNow key was disconnected. Restore it in Connections and verify the hosted file.", "/connections/indexnow");
  return owner("link_required", "An IndexNow key is already configured. Confirm the exact site link in the profile before granting report access.", "/sites/" + new URL(site).hostname + "/profile");
}

export function guidance(ctx: ToolCtx, site: string, item: Integration, rows: Progress[]): Guidance | undefined {
  const ns = item.provider;
  if (ns === "pagespeed") return;
  const row = rows.find(r => r.provider === ns);
  if (item.state === "connect" && ns !== "indexnow") return connect(item);
  if (item.property && item.state !== "connect") {
    if (row?.measurement_id) return { owner_action_required: false, reason: "linked", measurement_id: row.measurement_id,
      instructions: "Return the measurement ID. Only install tracking with site authorization and the intended consent settings, then check Realtime." };
    return;
  }
  if (ns === "indexnow" && (item.state === "link" || item.property)) return missingIndexNow(site, item);
  if (ns === "cloudflare" || ns === "clarity") return owner("link_required", "Confirm the exact property in the site profile and grant access to its reports.", "/sites/" + new URL(site).hostname + "/profile");
  if (ctx.onboarding?.[ns]) return next(site, ns, ctx, row);
  if (ctx.scope === "write" && !ctx.grants && (!ctx.mode || ctx.mode === "direct"))
    return { owner_action_required: false, reason: "direct", instructions: "Check sites.discover before setup. Confirm the exact link in sites.save_site, preserving all other mappings." };
  return owner("setup_grant_required", setupInstructions(ns), "/tokens");
}
