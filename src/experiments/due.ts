import { operation, database } from "../effects/program";
import type { ToolCtx } from "../registry";
import { permitted } from "../signals/store";
import type { Site } from "../sites/model";
import { nowSec } from "../util";
import { localDay } from "./design";

export const dueExperiments = operation(function* (ctx: ToolCtx, sites: Pick<Site, "site_url" | "properties">[]) {
  const grants = Object.fromEntries(sites.map(site => [site.site_url, permitted(ctx, site)]));
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT e.site_url,e.windows->>'due_on' AS due_on,e.plan->>'time_zone' AS zone
     FROM json_each(?1) s JOIN json_each(s.value) a
     JOIN site_experiments e ON e.site_url=s.key AND e.source=a.key AND e.property=a.value
     WHERE e.decision IS NULL AND e.latest_id IS NULL AND e.windows IS NOT NULL`,
  ).bind(JSON.stringify(grants)).all<{ site_url: string; due_on: string; zone: string }>());
  const due = new Map<string, number>();
  const dates = new Map<string, string>();
  for (const row of results) {
    const today = dates.get(row.zone) ?? localDay(nowSec(), row.zone);
    dates.set(row.zone, today);
    if (today >= row.due_on) due.set(row.site_url, (due.get(row.site_url) ?? 0) + 1);
  }
  return due;
});
