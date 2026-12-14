import { openSecret } from "../creds";
import { readJson } from "../read-json";
import type { Env } from "../registry";
import type { ReportData } from "../signals/model";
import { nowSec, OpError } from "../util";
import { frictionReport } from "./normalize";

interface Connection {
  config_id: string;
  credential: string;
  cached_at: number | null;
  cache: string | null;
}

async function reserve(db: D1Database, id: string, now: number, midnight: number) {
  const [, reservation] = await db.batch([
    db.prepare("DELETE FROM clarity_attempts WHERE started_at<=?1").bind(now - 172800),
    db.prepare(
      `INSERT INTO clarity_attempts(id,config_id,project_id,token_hash,started_at)
       SELECT ?1,c.config_id,c.project_id,c.token_hash,?2 FROM site_clarity c
       WHERE c.config_id=?3 AND COALESCE(c.cached_at,0)<?4
       AND NOT EXISTS(SELECT 1 FROM clarity_attempts WHERE config_id=?3 AND started_at>?2-900)
       AND (SELECT count(*) FROM clarity_attempts
        WHERE started_at>?2-86400 AND (project_id=c.project_id OR token_hash=c.token_hash))<8`,
    ).bind(crypto.randomUUID(), now, id, midnight),
  ]);
  return reservation?.meta.changes === 1;
}

async function download(env: Env, sealed: string) {
  const key = await openSecret(env, sealed);
  const endpoint = "https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1&dimension1=URL";
  const res = await fetch(endpoint, {
    headers: { Authorization: "Bearer " + key }, redirect: "manual", signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!res) throw new OpError("Clarity did not respond. Wait at least 15 minutes before trying again.");
  if (res.status === 401 || res.status === 403) throw new OpError("Clarity rejected the token. Check the project in Connections.");
  if (res.status === 429) throw new OpError("Clarity’s export quota is exhausted. Try again tomorrow.");
  if (!res.ok) throw new OpError("Clarity could not provide the export. Check the project or try again later.");
  try { return await readJson(res, 6 * 1024 * 1024); }
  catch { throw new OpError("Clarity returned an unreadable or oversized export."); }
}

async function eligible(db: D1Database, site: string) {
  const { results } = await db.prepare(
    `SELECT url FROM site_pages WHERE site_url=?1 AND expectation='index' AND length(url)<=700
     AND url NOT GLOB '*[?#@]*' AND instr(url,'%40')=0 ORDER BY intent DESC,observed_at DESC,url LIMIT 10001`,
  ).bind(site).all<{ url: string }>();
  if (!results.length) throw new OpError("Add public indexable URLs without queries to the page inventory before collecting Clarity.");
  return results.map(r => r.url);
}

export async function exportFor(env: Env, site: string): Promise<ReportData> {
  const db = env.DB;
  const config = await db.prepare("SELECT config_id,credential,cached_at,cache FROM site_clarity WHERE site_url=?1")
    .bind(site).first<Connection>();
  if (!config) throw new OpError("Connect Clarity to this site first.");
  const now = nowSec();
  const midnight = now - now % 86400;
  if (config.cached_at && config.cached_at >= midnight && config.cache) return JSON.parse(config.cache);
  const inventory = await eligible(db, site);
  if (!await reserve(db, config.config_id, now, midnight)) {
    const cache = await db.prepare("SELECT cache FROM site_clarity WHERE site_url=?1 AND config_id=?2 AND cached_at>=?3")
      .bind(site, config.config_id, midnight).first<string>("cache");
    if (cache) return JSON.parse(cache);
    throw new OpError("Clarity export already requested or budget used. Wait 15 minutes between attempts. Limit 8 per project or token in 24 hours.");
  }
  const raw = await download(env, config.credential);
  const report = frictionReport(raw, site, inventory.slice(0,10000), now);
  if (inventory.length > 10000) report.coverage += " Matched against the top 10,000 inventory pages by intent and recency.";
  const cache = JSON.stringify(report);
  if (new TextEncoder().encode(cache).length > 1500000) throw new OpError("The Clarity report exceeded the archive size limit.");
  const saved = await db.prepare("UPDATE site_clarity SET cache=?1,cached_at=?2 WHERE site_url=?3 AND config_id=?4")
    .bind(cache, now, site, config.config_id).run();
  if (!saved.meta.changes) throw new OpError("The Clarity connection changed. Check the current project first.");
  return report;
}
