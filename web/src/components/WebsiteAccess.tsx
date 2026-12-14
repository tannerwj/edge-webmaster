import { useEffect, useState } from "react";
import { labels, reason, workspace } from "../sites/client";
import type { Properties, Provider, SiteSummary } from "../../../src/sites/model";

type Website = SiteSummary & { properties: Properties };
export type WebsiteGrant = { site_url: string; revision: number; providers: string[] };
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

export function WebsiteAccess({ initial, value, change }: {
  initial: string; value: WebsiteGrant | null; change: (next: WebsiteGrant | null) => void;
}) {
  const [sites, setSites] = useState<Website[]>();
  const [error, setError] = useState("");
  const selected = sites?.find(s => s.site_url === value?.site_url);
  function select(site?: Website) {
    change(site ? { site_url: site.site_url, revision: site.revision, providers: [...Object.keys(site.properties), "pagespeed"] } : null);
  }
  useEffect(() => {
    let active = true;
    websites().then(all => {
      if (!active) return;
      setSites(all);
      select(all.find(s => s.site_url === initial));
    }, err => { if (active) setError(reason(err)); });
    return () => { active = false; };
  }, [initial]);
  if (error) return <p role="alert">{error}</p>;
  if (!sites) return <p>Loading websites…</p>;
  if (!sites.length) return <p><a href="/sites">Save a website</a> to grant access to its reports.</p>;
  return <fieldset className="grants"><legend>Website reports</legend>
    <select aria-label="Website" required value={selected?.site_url ?? ""}
      onChange={e => select(sites.find(s => s.site_url === e.target.value))}>
      <option value="">Choose a website…</option>
      {sites.map(site => <option key={site.site_url} value={site.site_url}>{new URL(site.site_url).hostname} · {site.name}</option>)}
    </select>
    {value && selected && <>
      <p className="muted small">Includes this site's profile, inventory, research and history. Choose which linked reports to allow. New property IDs need a new grant.</p>
      {Object.entries({ ...selected.properties, pagespeed: selected.site_url }).map(([ns, link]) => {
        const enabled = value.providers.includes(ns);
        return <label key={ns}><input type="checkbox" checked={enabled} onChange={() =>
          change({ ...value, providers: enabled ? value.providers.filter(x => x !== ns) : [...value.providers, ns] })} />
          {ns === "pagespeed" ? "PageSpeed" : labels[ns as Provider]} · {link}</label>;
      })}
    </>}
  </fieldset>;
}
