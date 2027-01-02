import { useEffect, useRef, useState } from "react";
import { labels, reason, workspace } from "../sites/client";
import { api } from "../api";
import type { AnalyticsChoices, Onboarding, Properties, Provider, SiteSummary, SubmissionAccess } from "../../../src/sites/model";

type Website = Pick<SiteSummary, "site_url" | "revision" | "name"> & { properties: Properties };
const blank: Website = { site_url: "", name: "", revision: 0, properties: {} };
import type { WebsitePermission } from "../api";
export type { WebsitePermission, WebsiteAssignment } from "../api";

export function websiteSettings({ site_url, revision, analytics_account, ...choices }: WebsiteGrant, level: string) {
  if (level === "managed" || level === "review") return { site_url, revision, analytics_account, preset: level };
  return { site_url, revision, providers: choices.providers, ...(level === "write" && choices) };
}

export function needsWebsite(value: WebsiteGrant | null, level: string) {
  return !value?.site_url.trim() || ((level === "managed" || level === "review") &&
    (value.analytics_account === undefined || value.analytics_account === "choose"));
}
export type WebsiteGrant = { site_url: string; revision: number; providers: string[]; onboarding?: Onboarding; submissions?: SubmissionAccess; analytics_account?: string };
export const accessLabels = { site: "One website", review: "Workspace and provider reads", direct: "Direct tools" };

async function websites() {
  const result: Website[] = [];
  let after: string | null = null;
  do {
    const page: { sites: Website[]; next: string | null } =
      await workspace("list_sites", { after: after ?? "", limit: 100 });
    result.push(...page.sites);
    after = page.next;
  } while (after);
  return result;
}

export function WebsiteAccess({ initial, value, change, level, exclude = [], editing }: {
  level: string; exclude?: string[]; editing?: WebsitePermission;
  initial: string; value: WebsiteGrant | null; change: (next: WebsiteGrant | null) => void;
}) {
  const [sites, setSites] = useState<Website[]>();
  const [error, setError] = useState("");
  const [choices, setChoices] = useState<AnalyticsChoices>();
  const managed = level === "managed" || level === "review";
  const selected = value?.revision === 0 ? blank : sites?.find(s => s.site_url === value?.site_url);
  const latest = useRef(value);
  latest.current = value;
  function select(site?: Website) {
    if (!site) return change(null);
    const { site_url, revision, properties } = site;
    const providers = [...Object.keys(properties), "pagespeed"].filter(key =>
      !editing || editing.onboarding?.[key as keyof Onboarding] || editing.grants[key] &&
        (key === "pagespeed" || editing.grants[key]![0] === properties[key as Provider]));
    const setup = Object.entries(editing?.onboarding ?? {}).filter(([key]) => !properties[key as Provider]);
    change({ site_url, revision, analytics_account: properties.ga4 ? "" : undefined, providers,
      onboarding: setup.length ? Object.fromEntries(setup) : undefined, submissions: editing?.submissions });
  }
  useEffect(() => {
    let active = true;
    websites().then(all => {
      if (!active) return;
      setSites(all);
      const prior = all.find(s => s.site_url === initial);
      if (editing && !prior) return setError("Website no longer available. Reload Agent access.");
      select(prior ?? (all.every(s => exclude.includes(s.site_url)) ? blank : undefined));
    }, err => { if (active) setError(reason(err)); });
    return () => { active = false; };
  }, [initial]);
  useEffect(() => {
    if (level === "read" || !selected || selected.properties.ga4 || !value) return;
    let active = true;
    setChoices(undefined);
    const ready = (list: AnalyticsChoices) => {
      if (!active) return;
      setChoices(list);
      const accounts = list.accounts;
      if (managed && latest.current) change({ ...latest.current, analytics_account: accounts.length > 1 ? "choose" : accounts[0]?.id ?? "" });
    };
    void api<AnalyticsChoices>("/api/google/analytics-accounts").then(({ data, res }) => {
      if (!res.ok || !Array.isArray(data.accounts)) throw new Error();
      ready(data);
    }).catch(() => ready({ accounts: [], notice: "Couldn’t load accounts. Enter an account ID or skip GA4." }));
    return () => { active = false; };
  }, [managed, level === "read", selected]);
  if (error) return <p role="alert">{error}</p>;
  if (!sites) return <p>Loading websites…</p>;
  const available = sites.filter(s => !exclude.includes(s.site_url));
  return <fieldset className="grants"><legend>Website</legend>
    {editing ? <strong>{new URL(initial).hostname}</strong> : <select aria-label="Website" required value={selected === blank ? "new" : selected?.site_url ?? ""}
      onChange={e => select(e.target.value === "new" ? blank : available.find(s => s.site_url === e.target.value))}>
      <option value="">Choose a website…</option>
      <option value="new">New website…</option>
      {available.map(site => <option key={site.site_url} value={site.site_url}>{new URL(site.site_url).hostname} · {site.name}</option>)}
    </select>}
    {value && selected === blank && <label>New website domain
      <input required autoComplete="off" autoCapitalize="none" placeholder="example.com" value={value.site_url}
        onChange={e => change({ ...value, site_url: e.target.value })} />
      <span className="small muted">Saving access also saves this website.</span></label>}
    {value && selected && managed && <>
      {!selected.properties.ga4 && <AnalyticsAccount choices={choices} account={value.analytics_account}
        change={analytics_account => change({ ...value, analytics_account })} />}
      <p className="small">Update the workspace, collect linked reports and set up missing Search Console, Bing and IndexNow links.
        {!selected.properties.gsc && " Domain verification covers subdomains and can add Google’s TXT record to the exact Cloudflare zone."}</p>
      <p className="small">{level === "managed" ? "Send sitemaps and changed URLs without further approval. Bing quota may be used."
        : "You review every sitemap and URL submission."}</p>
    </>}
    {value && selected && !managed && <>
      <p className="muted small">Includes this site's profile, inventory, research and history. Choose which linked reports to allow. Update access here if a link changes.</p>
      {Object.entries({ ...selected.properties, pagespeed: selected.site_url || value.site_url }).map(([ns, link]) => {
        const enabled = value.providers.includes(ns);
        return <label key={ns}><input type="checkbox" checked={enabled} onChange={() =>
          change({ ...value, providers: enabled ? value.providers.filter(x => x !== ns) : [...value.providers, ns] })} />
          {ns === "pagespeed" ? "PageSpeed" : labels[ns as Provider]} · {link}</label>;
      })}
      {level === "write" && <>
        <SetupOptions choices={choices} links={selected.properties} setup={value.onboarding} change={onboarding => change({ ...value, onboarding })} />
        <label>Submissions<select value={value.submissions ?? ""} onChange={e =>
          change({ ...value, submissions: e.target.value as SubmissionAccess || undefined })}>
          <option value="">Review each request</option><option value="sitemaps">Allow sitemaps</option>
          <option value="all">Allow sitemaps and changed URLs</option>
        </select></label>
      </>}
    </>}
  </fieldset>;
}

function AnalyticsAccount({ choices, account, change }: {
  choices?: AnalyticsChoices; account?: string; change: (value: string) => void;
}) {
  if (!choices) return <p role="status">Looking up Analytics accounts…</p>;
  if (!choices.accounts.length) return <label>Google Analytics account ID
    <input inputMode="numeric" pattern="[1-9][0-9]{0,21}" value={account ?? ""} onChange={e => change(e.target.value.trim())} />
    <span className="small">{choices.notice} <a href="/connections/google-analytics" target="_blank" rel="noopener noreferrer">Test connection</a>. Leave blank to skip GA4.</span>
  </label>;
  return <label>Google Analytics account<select aria-label="Google Analytics account" value={account ?? ""} onChange={e => change(e.target.value)}>
    {choices.accounts.length > 1 && account === "choose" && <option value="choose">Choose an account…</option>}
    {choices.accounts.map(a => <option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}
    <option value="">Skip GA4</option>
  </select>{account && account !== "choose" && <span className="small">Allows one GA4 property and web stream. Tracking is installed separately.</span>}</label>;
}

export function SetupSummary({ setup, submissions }: { setup?: Onboarding; submissions?: SubmissionAccess }) {
  return <>{submissions && <small>Automatic submissions · {submissions === "all" ? "Sitemaps and changed URLs" : "Sitemaps"}</small>}
    {setup && <small>Property setup · {Object.entries(setup).map(([key, setting]) =>
    labels[key as Provider] + (setting === true ? "" : " (" + (setting === "domain_cloudflare" ? "domain and Cloudflare TXT" : setting) + ")")).join(" / ")}</small>}</>;
}

function SetupOptions({ choices, links, setup = {}, change }: {
  choices?: AnalyticsChoices;
  links: Properties; setup?: Onboarding; change: (settings?: Onboarding) => void;
}) {
  function set(key: keyof Onboarding, value: string | boolean) {
    const next = { ...setup, [key]: value };
    if (!value) delete next[key];
    change(Object.keys(next).length ? next : undefined);
  }
  if (links.gsc && links.bing && links.ga4 && links.indexnow) return null;
  return <fieldset><legend>Property setup · optional</legend>
    <p className="small">Allow this agent to create, verify, link and collect reports for the selected services.</p>
    {!links.gsc && <label>Search Console property setup<select value={setup.gsc ?? ""} onChange={e => set("gsc", e.target.value)}>
      <option value="">No setup</option><option value="prefix">HTTPS prefix · this host</option>
      <option value="domain">Domain · publish TXT separately</option>
      <option value="domain_cloudflare">Domain · add Google TXT via Cloudflare</option></select>
      {setup.gsc?.startsWith("domain") && <span className="small">Domain access includes all protocols and subdomains.
        {setup.gsc === "domain_cloudflare" && " Allow adding only Google’s TXT record to this exact zone. Requires Zone Read and DNS Write."}</span>}</label>}
    {(["bing", "indexnow"] as const).map(key => !links[key] && <label key={key}>
      <input type="checkbox" checked={!!setup[key]} onChange={e => set(key, e.target.checked)} /> {labels[key]}</label>)}
    {!links.ga4 && <AnalyticsAccount choices={choices} account={setup.ga4} change={id => set("ga4", id)} />}
  </fieldset>;
}
