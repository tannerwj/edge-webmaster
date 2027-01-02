import type { AnalyticsChoices } from "./sites/model";
import { analyticsChoices } from "./agent-accounts";
import { database, operation } from "./effects/program";
import type { Env } from "./registry";
import { OpError, str } from "./util";

export const escape = (value: string) => value.replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]!);

export function consentPage(body: string, headers?: Headers, status = 200) {
  const output = new Headers(headers);
  output.set("content-type", "text/html; charset=utf-8");
  output.set("cache-control", "no-store");
  output.set("referrer-policy", "no-referrer");
  output.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Connect an agent · Edge Webmaster</title><style>
  *{box-sizing:border-box}html{color-scheme:light dark}body{background:light-dark(#f5f6f1,#101814);color:light-dark(#182820,#eaf2eb);font:16px/1.5 system-ui;margin:0;padding:clamp(16px,5vh,60px) 16px}
  main{margin:auto;max-width:30rem;padding:clamp(18px,5vw,32px);border:1px solid #73847965;border-radius:18px;background:light-dark(#fff,#18231e);box-shadow:0 12px 36px #0001;overflow-wrap:anywhere}
  h1{font-size:clamp(23px,6vw,30px);line-height:1.15;margin:0}p{margin:10px 0;color:light-dark(#56665f,#b7c8bf)}
  fieldset{padding:0;border:0;margin:16px 0;min-width:0}legend{font-weight:650;margin-bottom:6px;padding:0}
  label{display:flex;align-items:center;gap:10px;padding:8px 0;cursor:pointer}input{accent-color:#24705f}
  select,textarea,input[type=text]{width:100%;font:inherit;min-height:44px;padding:8px 10px;border:1px solid #73847985;border-radius:9px;background:transparent;color:inherit;text-overflow:ellipsis}small{display:block;margin:8px 0;font-size:14px}
  textarea{display:block;resize:vertical}.checklist{max-height:12rem;overflow-y:auto}.checklist label{padding:6px 0}
  form:has([value=new]:checked) .new-domain,form:has([value=multiple]:checked) .several{display:block}
  .new-domain,.several,.site,.all,.standard,.custom,.analytics,.review,.send,.dns,.choose,.new-bing,.new-index,.missing{display:none}
  form:has(.website:checked) .site,form:has(.workspace:checked) .all,form:has(.preset:checked) .standard,form:has(.manual:checked) .custom,
  form:has(.needs-ga4:checked) .analytics,form:has(.needs-gsc:checked) .dns,form:has([value=managed]:checked) .send,form:has([value=review].preset:checked) .review{display:block}
  form:has(.needs-bing:checked) .new-bing,form:has(.needs-indexnow:checked) .new-index{display:flex}
  form:has(.missing-setup:checked) .missing{display:block}
  form:not(:has(.needs-gsc:checked,.needs-bing:checked,.needs-indexnow:checked)) .other-setup,.analytics:has(option[value=""]:checked) .ga4-note,.analytics:has(option[value=choose]:checked) .ga4-note{display:none}
  form:has(.needs-ga4:checked):has(.preset:checked):has([value=choose]:checked) .choose{display:block}
  form:has(.needs-ga4:checked):has(.preset:checked):has([value=choose]:checked) button[value=approve]{display:none}
  .summary{padding:4px 14px;margin:12px 0;background:#3b927712;border-radius:10px}
  .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}button{font:inherit;font-weight:650;min-height:44px;padding:8px 16px;border-radius:8px;cursor:pointer;border:1px solid #73847965}button[value=approve]{background:#24705f;border-color:#24705f;color:white;flex-grow:1}
  </style><main>${body}</main></html>`, { headers: output, status });
}

const analyticsLink = '<a href="/connections/google-analytics" target="_blank" rel="noopener noreferrer">Google Analytics 4 → Test connection</a>';

function parentAccount({ accounts, notice }: AnalyticsChoices, custom = false) {
  const field = custom ? "ga4" : "parent";
  if (!accounts.length) return `<small>${escape(notice ?? "")} ${analyticsLink}</small>
    <input name="${field}" type="text" aria-label="GA4 account ID" inputmode="numeric" maxlength="22" autocomplete="off" placeholder="Account ID · leave blank to skip GA4">`;
  return `<select name="${field}" aria-label="Google Analytics account">
    ${!custom && accounts.length > 1 ? '<option value="choose">Choose an account…</option>' : ""}
    ${accounts.map(a => `<option value="${a.id}">${escape(a.name)} · ${a.id}</option>`).join("")}
    <option value=""${custom ? " selected" : ""}>Skip GA4</option></select>
    <small class="choose">Choose one account or skip GA4 to continue.</small>
    <small class="ga4-note">Allows one GA4 property and web stream per website. Tracking is installed separately.</small>`;
}

const customOptions = (analytics: AnalyticsChoices) => `<div class="custom"><fieldset class="missing"><legend>Property setup</legend>
  <div class="dns"><select name="gsc" aria-label="Search Console property setup">
    <option value="">Skip Search Console setup</option><option value="prefix">HTTPS prefix · this host</option>
    <option value="domain">Domain · publish TXT separately</option>
    <option value="domain_cloudflare">Domain · add Google TXT via Cloudflare</option></select>
  <small>Domain access includes all protocols and subdomains. Cloudflare can add only Google’s verification TXT to this zone.</small></div>
  <label class="new-bing"><input type="checkbox" name="bing">Bing Webmaster Tools</label>
  <label class="new-index"><input type="checkbox" name="indexnow">IndexNow key file</label>
  <div class="analytics"><small>Google Analytics account</small>${parentAccount(analytics, true)}</div></fieldset>
  <fieldset><legend>Submissions</legend>
  <select name="submissions" aria-label="Submissions">
    <option value="">Review each request</option>
    <option value="sitemaps">Allow sitemaps</option>
    <option value="all">Allow sitemaps and changed URLs</option>
  </select><small>Automatic sends use only permitted links and may use quota.</small></fieldset></div>`;

function accessLevel(analytics: AnalyticsChoices) {
  return `<div class="site"><fieldset><legend>Agent access</legend>
    <select name="level" aria-label="Agent access">
      <option class="preset" value="managed">Manage this site</option>
      <option class="preset" value="review">Manage with submission review</option>
      <option value="read">Read only</option>
      <option class="manual" value="custom">Custom access</option>
    </select></fieldset>
    <div class="standard">
      <fieldset class="analytics"><legend>Google Analytics account</legend>${parentAccount(analytics)}</fieldset>
      <div class="summary"><small>Update the workspace and collect reports. Current links stay in place.</small>
      <small class="other-setup">Set up missing Search Console, Bing and IndexNow links.</small>
      <small class="dns">Domain verification covers subdomains and can add Google’s TXT record to this zone through Cloudflare.</small>
      <small class="send">Send sitemaps to Google and Bing, and changed URLs to Bing and IndexNow without further approval. Bing quota may be used.</small>
      <small class="review">You review every sitemap and URL submission before it goes out.</small></div>
    </div>${customOptions(analytics)}</div>
    <fieldset class="all"><legend>All sites, including future sites</legend>
    <select name="scope" aria-label="Workspace permissions"><option value="read">Read only</option><option value="write">Read and write</option></select>
    <small>Includes provider reads. Direct tools with write access can change services, submit URLs and spend approved budgets.</small></fieldset>`;
}

interface Website { site_url: string; revision: number; properties: string }

function siteOption(site: Website, selected: boolean) {
  const links = JSON.parse(site.properties);
  const missing = ["ga4", "gsc", "bing", "indexnow"].filter(key => !links[key]);
  const classes = ["website", ...missing.map(key => "needs-" + key)];
  if (missing.length) classes.push("missing-setup");
  const value = site.revision + "|" + escape(site.site_url);
  const label = escape(new URL(site.site_url).hostname);
  return {
    html: `<option value="${value}" class="${classes.join(" ")}"${selected ? " selected" : ""}>${label}</option>`,
    box: `<label><input type="checkbox" name="selected" value="${value}">${label}</label>`,
  };
}

export const consentChoices = operation(function* (env: Env, readOnly: boolean) {
  const { results } = yield* database(() => env.DB.prepare(
    "SELECT site_url,revision,properties FROM sites ORDER BY site_url LIMIT 1001"
  ).all<Website>());
  const sites = results.slice(0, 1000).map(site => siteOption(site, results.length === 1));
  const analytics = readOnly ? { accounts: [] } : yield* analyticsChoices(env);
  const setup = "website needs-ga4 needs-gsc needs-bing needs-indexnow missing-setup";
  return `<fieldset><legend>Website</legend><select required name="access" aria-label="Website">
    <option value="">Choose a website…</option>
    <option class="${setup}" value="new"${sites.length ? "" : " selected"}>New website…</option>
    <option class="${setup}" value="multiple">Multiple websites…</option>
    ${sites.length ? '<optgroup label="One website">' + sites.map(option => option.html).join("") + '</optgroup>' : ""}
    <optgroup label="Workspace access"><option class="workspace" value="review">All sites · provider reads</option><option class="workspace" value="direct">All sites · direct tools</option></optgroup></select>
    <div class="new-domain"><label for="domain">New website domain</label>
      <input type="text" name="domain" id="domain" placeholder="example.com" autocapitalize="none" autocomplete="off">
      <small>Approval saves this website and grants access only to this domain.</small></div>
    <div class="several"><small>Choose the sites this agent manages. You can change access for each site later in Agent access.</small>
      <div class="checklist">${sites.map(s => s.box).join("")}</div>
      <label for="domains">New domains · one per line</label>
      <textarea id="domains" name="domains" rows="2" placeholder="example.com" autocapitalize="none" autocomplete="off"></textarea>
      <small>New domains will be saved on approval. The settings below apply to every selected site. Setup only applies to missing links.</small></div>
    ${results.length > 1000 ? "<small>For sites beyond this list, create a website token in the dashboard.</small>" : ""}
    </fieldset>${readOnly ? '<input type="hidden" name="scope" value="read"><p>Read only</p>' : accessLevel(analytics)}`;
});

function custom(form: FormData) {
  const account = str(form.get("ga4")).trim();
  const gsc = str(form.get("gsc"));
  const selected = { ...(gsc && { gsc }), ...(account && { ga4: account }),
    ...(form.has("bing") && { bing: true }), ...(form.has("indexnow") && { indexnow: true }) };
  return { onboarding: Object.keys(selected).length ? selected : undefined, submissions: str(form.get("submissions")) || undefined };
}

function savedSite(value: unknown) {
  const parts = str(value).split("|");
  if (parts.length !== 2 || !/^[1-9]\d*$/.test(parts[0]!)) throw new OpError("Go back and choose a website.");
  return { site_url: parts[1], revision: Number(parts[0]) };
}

function siteSettings(form: FormData, level: unknown) {
  if (level === "read") return { scope: "read" };
  if (level === "managed" || level === "review")
    return { scope: "write", preset: level, analytics_account: str(form.get("parent")).trim() };
  if (level && level !== "custom") throw new OpError("Choose a valid website permission.");
  return { scope: level === "custom" ? "write" : form.get("scope"), ...custom(form) };
}

export function consentSettings(form: FormData) {
  const access = form.get("access");
  const level = form.get("level");
  if (access === "direct" || access === "review") {
    if (!level && Object.values(custom(form)).some(Boolean)) throw new OpError("Select one website for property setup or delegated submissions.");
    return { mode: access, scope: form.get("scope") };
  }
  const settings = siteSettings(form, level);
  if (access === "multiple") {
    const added = str(form.get("domains")).split(/\s+/).filter(Boolean).map(site_url => ({ site_url, revision: 0 }));
    const selected = [...form.getAll("selected").map(savedSite), ...added];
    return { mode: "site", scope: settings.scope, websites: selected.map(site => ({ ...site, ...settings })) };
  }
  const site = access === "new" ? { site_url: str(form.get("domain")).trim(), revision: 0 } : savedSite(access);
  return { mode: "site", ...settings, ...site };
}
