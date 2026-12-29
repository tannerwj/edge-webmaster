import { operation, database } from "../effects/program";
import type { ToolCtx } from "../registry";
import { brandKey } from "../visibility/brands";
import { bounds } from "./design";
import type { CountRow, StudyPreview } from "./model";

export const matches = `FROM json_each(?2) p CROSS JOIN json_each(?3) t
  JOIN visibility_answers a ON a.site_url=?1 AND a.prompt_id=p.value
   AND a.engine=t.value->>'engine' AND a.model=t.value->>'model' AND a.channel=t.value->>'channel'
   AND a.observed_at>=?4 AND a.observed_at<?5`;

const count = `SELECT p.value AS prompt_id,t.key AS target,
    count(*) AS observations, sum(a.review IS NOT NULL AND a.classification IS ?9) AS reviewed,
    sum(a.classification IS NOT ?9) AS recheck,
    sum(coalesce(json_array_length(a.review,'$.recommendations'),0)) AS recommendations,
    sum(EXISTS(SELECT 1 FROM json_each(a.citations) c
        WHERE instr(c.value,?7)=1 OR instr(c.value,?8)=1)) AS cited,
    count(DISTINCT cast(a.observed_at/86400 AS INTEGER)) AS days,
    sum(a.observed_at>=?6 AND a.observed_at<?6+86400) AS today,
    max(a.observed_at) AS last_at,min(CASE WHEN a.review IS NULL OR a.classification IS NOT ?9 THEN a.id END) AS review_id
    ${matches} GROUP BY p.value,t.key`;

const evidence = `SELECT p.value AS prompt_id,t.key AS target,m.value AS brand,
    count(*) AS mentions,count(r.value) AS recommended,sum(CASE WHEN r.key=0 THEN 1 ELSE 0 END) AS first,
    sum(coalesce(r.key+1,0)) AS positions,count(b.value) AS tagged,
    sum(CASE WHEN b.value->>'sentiment'='positive' THEN 1 ELSE 0 END) AS positive
    ${matches} JOIN json_each(a.mentions) m
    LEFT JOIN json_each(a.review,'$.recommendations') r ON r.value=m.value
    LEFT JOIN json_each(a.review,'$.associations') b ON b.value->>'brand'=m.value
    WHERE m.value IN (SELECT value FROM json_each(?6))
    GROUP BY p.value,t.key,m.value`;

export interface Tagged {
  prompt_id: string;
  target: number;
  brand: string;
  mentions: number;
  recommended: number;
  first: number;
  positions: number;
  tagged: number;
  positive: number;
}

export const groupKey = (row: Pick<CountRow, "prompt_id" | "target">) => row.prompt_id + "/" + row.target;

export function params(view: StudyPreview, period: "current" | "previous") {
  const { study, dates } = view;
  return [study.site_url, JSON.stringify(study.prompt_ids), JSON.stringify(study.targets), ...bounds(dates)[period]];
}

export const counts = operation(function* (ctx: ToolCtx, view: StudyPreview) {
  const { site_url } = view.study;
  const classification = yield* brandKey(view.study);
  const { results } = yield* database(() => ctx.env.DB.prepare(count)
    .bind(...params(view, "current"), bounds(view.dates).today, site_url, site_url.replace(/^https:/, "http:"),
      classification).all<CountRow>());
  return results;
});

export const studyRows = operation(function* (ctx: ToolCtx, view: StudyPreview) {
  const { study, dates } = view;
  const brands = JSON.stringify([study.brand, ...study.competitors]);
  const start = bounds(dates).today;
  const classification = yield* brandKey(study);
  const statements = (period: "current" | "previous") => {
    const fields = params(view, period);
    return [
      ctx.env.DB.prepare(count).bind(...fields, start, study.site_url, study.site_url.replace(/^https:/, "http:"), classification),
      ctx.env.DB.prepare(evidence).bind(...fields, brands),
    ];
  };
  const rows = yield* database(() => ctx.env.DB.batch([...statements("current"), ...statements("previous")]));
  const side = (i: number) => ({
    counts: rows[i]!.results as unknown as CountRow[],
    tagged: rows[i + 1]!.results as unknown as Tagged[],
  });
  return { current: side(0), previous: side(2) };
});
