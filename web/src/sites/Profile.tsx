import { useState, type FormEvent } from "react";
import type { Connector } from "../api";
import { Link, navigate } from "../components/nav";
import { field, labels, lines, reason, rootPath, workspace } from "./client";
import { PROVIDERS, type Site, type Provider, type Properties } from "../../../src/sites/model";

const lists = [
  ["topics", "Topics", "Questions or search themes you care about"],
  ["competitors", "Competitors", "Brand names used in comparisons"],
  ["aliases", "Brand aliases", "Alternate spellings of your brand"],
  ["facts", "Verified facts", "Public claims you want agents to check"],
] as const;

function propertyOptions(c?: Connector) {
  const items = c?.health?.items ?? [];
  if (c?.namespace !== "ga4") return items.map(value => ({ value, label: value }));
  return (c.health?.propertyIds ?? []).map((id, i) => ({ value: id.replace(/^properties\//, ""), label: items[i] ?? id }));
}

function PropertyField({ provider, connector, value, set }: {
  provider: Provider; connector?: Connector; value: string; set: (text: string) => void;
}) {
  if (provider === "clarity") return <div><span>Clarity</span>
    <p className="small">{value || "No project connected"}</p>
    <Link href="/connections/microsoft-clarity">Manage site tokens →</Link></div>;
  const options = propertyOptions(connector);
  const hint = provider === "ga4" ? "Numeric property ID" : provider === "gsc" ? "sc-domain:example.com" : "https://example.com/";
  return <div>
    <label>{labels[provider]}
      <input list={"options-" + provider} value={value} placeholder={hint} onChange={e => set(e.target.value)} />
    </label>
    <datalist id={"options-" + provider}>{options.map(option =>
      <option key={option.value} value={option.value}>{option.label}</option>)}</datalist>
    <span className="small muted">{connector?.configured ? options.length + " discovered" :
      <Link href={"/connections/" + connector?.id}>Set up {labels[provider]}</Link>}</span>
  </div>;
}

function suggestedProperties(domain: string, connectors: Connector[]) {
  const site = "https://" + domain + "/";
  const linked: Properties = {};
  for (const ns of PROVIDERS) {
    if (ns === "ga4") continue;
    const options = propertyOptions(connectors.find(c => c.namespace === ns)).map(o => o.value);
    const match = options.find(v => v === site) ?? (ns === "gsc" ? options.find(v => v === "sc-domain:" + domain) : undefined);
    if (match) linked[ns] = match;
  }
  return linked;
}

export function ProfileForm({ site, connectors }: { site?: Site; connectors: Connector[] }) {
  const seed = site ? new URL(site.site_url).hostname : new URLSearchParams(location.search).get("domain") ?? "";
  const [domain, setDomain] = useState(seed);
  const [properties, setProperties] = useState<Properties>(() => site?.properties ?? suggestedProperties(seed, connectors));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const profile = site?.profile;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    const data = new FormData(event.currentTarget);
    try {
      const saved = await workspace<Site>("save_site", {
        site_url: domain, name: data.get("name"), revision: site?.revision,
        properties,
        profile: {
          question_style: data.get("question_style"), offering: data.get("offering"), audience: data.get("audience"), market: data.get("market"), goal: data.get("goal"),
          ...Object.fromEntries(lists.map(([key]) => [key, lines(field(data, key))])),
        },
      });
      navigate(rootPath(saved.site_url));
    } catch (err) { setError(reason(err)); }
    finally { setSaving(false); }
  }
  return <form onSubmit={e => void submit(e)}>
    <section className="card">
      <h2>{site ? "Business profile" : "Add a site"}</h2>
      <p className="muted">Give agents enough context to choose useful work. Keep credentials and private customer information out of this profile.</p>
      <div className="site-fields">
        <label>Domain<input required readOnly={!!site} value={domain} onChange={e => setDomain(e.target.value)} placeholder="example.com" /></label>
        <label>Brand name<input required name="name" maxLength={100} defaultValue={site?.name} placeholder="Example Studio" /></label>
        <label>What you offer<textarea name="offering" rows={3} maxLength={700} defaultValue={profile?.offering} placeholder="Products, services or expertise" /></label>
        <label>Who you serve<textarea name="audience" rows={3} maxLength={700} defaultValue={profile?.audience} placeholder="Your ideal customer and their needs" /></label>
        <label>Target market<input name="market" maxLength={200} defaultValue={profile?.market} placeholder="United States, English" /></label>
        <label>Primary goal<input name="goal" maxLength={500} defaultValue={profile?.goal} placeholder="Increase qualified signups" /></label>
        <label>Question style<select name="question_style" defaultValue={profile?.question_style ?? "commerce"}>
          <option value="commerce">Commerce</option><option value="catalog">Catalog</option>
          <option value="media">Media and entertainment</option><option value="informational">Informational</option>
        </select></label>
        {lists.map(([key, label, placeholder]) => <label key={key}>{label} · one per line
          <textarea rows={3} name={key} defaultValue={profile?.[key].join("\n")} placeholder={placeholder} />
        </label>)}
      </div>
    </section>
    <section className="card">
      <h2>Linked properties</h2>
      <p className="muted">Choose the exact ID for each service. Leave unneeded fields blank. A link records your selection and grants no new provider rights.</p>
      <div className="site-fields">
        {PROVIDERS.map(ns => <PropertyField key={ns} provider={ns} connector={connectors.find(c => c.namespace === ns)}
          value={properties[ns] ?? ""} set={value => setProperties(prev => ({ ...prev, [ns]: value }))} />)}
      </div>
    </section>
    {error && <p className="result-bad" role="alert">{error}</p>}
    <div className="row">
      <button disabled={saving}>{saving ? "Saving…" : site ? "Save profile" : "Save site"}</button>
      <Link href={site ? rootPath(site.site_url) : "/sites"}>Cancel</Link>
    </div>
  </form>;
}
