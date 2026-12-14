import { useEffect, useState } from "react";
import { api, errText } from "../api";
import type { Site, SiteChange } from "../../../src/sites/model";

export type Context = Site & { changes: SiteChange[] };
export const rootPath = (url: string, page = "overview") => "/sites/" + new URL(url).hostname + "/" + page;
export const pagePath = (site: string, url: string) => rootPath(site, "pages/detail") + "?url=" + encodeURIComponent(url);
export const lines = (text: string) => text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
export const reason = (err: unknown) => err instanceof Error ? err.message : "Could not complete the request.";
export const labels = { gsc: "Search Console", bing: "Bing", ga4: "GA4", indexnow: "IndexNow", cloudflare: "Cloudflare", clarity: "Clarity" };
export function field(form: FormData, key: string) {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
}

export async function workspace<T>(operation: string, args: object = {}) {
  const { res, data } = await api<T>("/api/workspace/" + operation, { method: "POST", body: JSON.stringify(args) });
  if (!res.ok) throw new Error(errText(data, "Could not complete the request."));
  return data;
}

export function useData<T>(operation: string, args: object) {
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: "" });
  const request = JSON.stringify(args);
  const key = operation + ":" + version + ":" + request;
  useEffect(() => {
    let active = true;
    workspace<T>(operation, JSON.parse(request)).then(
      data => { if (active) setState({ key, data }); },
      err => { if (active) setState({ key, error: reason(err) }); },
    );
    return () => { active = false; };
  }, [key, operation, request]);
  return {
    ...(state.key === key ? state : {}),
    reload: () => setVersion(v => v + 1),
  };
}
