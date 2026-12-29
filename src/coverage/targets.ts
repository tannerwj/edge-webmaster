import { operation, database, fail, type Steps } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, sitePage, textField } from "../sites/validate";
import { nowSec } from "../util";
import type { Page, PageTarget, Question, State, Target } from "./model";

export function publishable(page: Pick<Page,"expectation" | "canonical" | "url">) {
  return page.expectation === "index" && (!page.canonical || page.canonical === page.url);
}

export function eligibleUrl(value: string, root: string) {
  return value.startsWith(root) && value.length <= 900 && !/[?#@]|%40/i.test(value) && URL.parse(value)?.href === value;
}

export function targetState(now: number, target?: Target, page?: Pick<Page,"url" | "revision" | "expectation" | "canonical">, candidates = 0): State {
  if (!target?.url) return candidates ? "candidate" : "unmapped";
  if (!page || page.revision !== target.page_revision || !publishable(page) || now - target.updated_at >= 90 * 86400)
    return "recheck";
  return target.proof_index == null ? "needs_proof" : "supported";
}

const chosen = operation(function* (ctx: ToolCtx, args: Args, root: string) {
  if (args.clear === true) {
    if (args.url || args.proof || args.page_revision || args.note) return yield* fail("To clear a target use only its question, revision and clear flag.");
    return { url: null, page_revision: null, proof_index: null, note: "" };
  }
  const url = sitePage(args.url, root);
  if (!eligibleUrl(url,root)) return yield* fail("Choose a public page on this host without queries or contact details.");
  const page_revision = integer(args.page_revision,1,1e9,"Page revision");
  const item = yield* database(() => ctx.env.DB.prepare(
    "SELECT url,expectation,canonical,evidence FROM site_pages WHERE site_url=?1 AND url=?2 AND revision=?3",
  ).bind(root,url,page_revision).first<Page & { evidence: string }>());
  if (!item || !publishable(item)) return yield* fail("Use the current inventory revision of an indexable page that is its own canonical.");
  const proof = textField(args.proof, "Firsthand evidence",500);
  const evidence: string[] = JSON.parse(item.evidence);
  const proof_index = proof ? evidence.indexOf(proof) : null;
  if (proof_index === -1) return yield* fail("Select an exact firsthand evidence entry from this page.");
  const note = textField(args.note, "Reason for this page",600,true);
  return { url, page_revision, proof_index, note };
});

export const setAnswerTarget = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx,args);
  const prompt = textField(args.prompt_id,"Question ID",80,true);
  const revision = integer(args.revision,0,1e9,"Target revision");
  if (revision === 0 && args.clear === true) return yield* fail("There is no saved target to clear.");
  const selection = yield* chosen(ctx,args,site.site_url);
  const result = yield* database(() => ctx.env.DB.prepare(
    `INSERT INTO answer_targets (site_url,prompt_id,url,page_revision,proof_index,note,updated_at,revision)
     SELECT ?1,?2,?3,?4,?5,?6,?7,?8+1
     WHERE EXISTS (SELECT 1 FROM visibility_prompts WHERE site_url=?1 AND id=?2)
       AND COALESCE((SELECT revision FROM answer_targets WHERE site_url=?1 AND prompt_id=?2),0)=?8
       AND (?3 IS NULL OR EXISTS (SELECT 1 FROM site_pages WHERE site_url=?1 AND url=?3 AND revision=?4))
     ON CONFLICT(site_url,prompt_id) DO UPDATE SET url=excluded.url,page_revision=excluded.page_revision,
       proof_index=excluded.proof_index,note=excluded.note,updated_at=excluded.updated_at,revision=excluded.revision
     RETURNING prompt_id,url,page_revision,proof_index,note,updated_at,revision`,
  ).bind(site.site_url,prompt,selection.url,selection.page_revision,selection.proof_index,selection.note,nowSec(),revision).first<Target>());
  if (!result) return yield* fail("The question, target or page changed. Reload the question brief and check both revisions.");
  return result;
});

export const targetsFor = operation(function* (ctx: ToolCtx, site: string, questions: Question[]) {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT t.prompt_id,t.url,t.page_revision,t.proof_index,t.note,t.updated_at,t.revision,p.title,p.topic,p.expectation,p.canonical,
       p.revision AS current_revision,json_array_length(p.evidence) AS proof_count,
       CASE WHEN p.revision=t.page_revision AND t.proof_index IS NOT NULL THEN json_extract(p.evidence,'$['||t.proof_index||']') END AS proof
     FROM answer_targets t LEFT JOIN site_pages p ON t.site_url=p.site_url AND t.url=p.url
     WHERE t.site_url=?1 AND t.prompt_id IN (SELECT value FROM json_each(?2))`,
  ).bind(site,JSON.stringify(questions.map(q => q.id))).all<Target & Pick<Page,"title" | "topic" | "canonical" | "expectation" | "proof_count"> &
    { current_revision: number | null; proof: string | null }>());
  return new Map(results.map(({ title,topic,expectation,canonical,proof_count,current_revision,proof,...target }) => {
    const page = target.url && current_revision ? { url: target.url,title,topic,expectation,canonical,proof_count,revision: current_revision } : undefined;
    return [target.prompt_id, { target, page, proof }];
  }));
});

export const pageTargets = operation(function* (ctx: ToolCtx, site: string, url: string, page: Pick<Page,"url" | "revision" | "expectation" | "canonical"> | null): Steps<PageTarget[]> {
  const { results } = yield* database(() => ctx.env.DB.prepare(
    `SELECT p.question,p.active,t.prompt_id,t.url,t.page_revision,t.proof_index,t.updated_at FROM answer_targets t
     JOIN visibility_prompts p ON p.id=t.prompt_id AND p.site_url=t.site_url
     WHERE t.site_url=?1 AND t.url=?2 ORDER BY p.active DESC,p.intent DESC,p.id LIMIT 20`,
  ).bind(site,url).all<Target & Pick<Question,"question" | "active">>());
  return results.map(t => ({ prompt_id: t.prompt_id, question: t.question, active: t.active, state: targetState(nowSec(),t,page ?? undefined) }));
});

interface TargetCounts { questions: number; unassigned: number; needs_proof: number; recheck: number; supported: number }

export const coverageBySite = operation(function* (ctx: ToolCtx, sites: string[], now: number = nowSec()) {
  const {results}=yield* database(() => ctx.env.DB.prepare(
    `WITH coverage AS (
       SELECT q.site_url,CASE
         WHEN t.url IS NULL THEN 'unassigned'
         WHEN t.updated_at<=?2 OR p.revision IS NOT t.page_revision OR p.expectation!='index'
              OR (p.canonical!='' AND p.canonical!=t.url) THEN 'recheck'
         WHEN t.proof_index IS NULL THEN 'needs_proof'
         ELSE 'supported' END AS state
       FROM visibility_prompts q
       LEFT JOIN answer_targets t ON q.site_url=t.site_url AND q.id=t.prompt_id
       LEFT JOIN site_pages p ON p.site_url=t.site_url AND p.url=t.url
       WHERE q.site_url IN (SELECT value FROM json_each(?1)) AND q.active=1)
     SELECT site_url,count(*) AS questions, count(*) FILTER (WHERE state='unassigned') AS unassigned,
       count(*) FILTER (WHERE state='recheck') AS recheck, count(*) FILTER (WHERE state='needs_proof') AS needs_proof,
       count(*) FILTER (WHERE state='supported') AS supported FROM coverage GROUP BY site_url`,
  ).bind(JSON.stringify(sites),now-90*86400).all<TargetCounts & {site_url:string}>());
  return new Map(results.map(({site_url,...counts})=>[site_url,counts]));
});

export const targetCounts = operation(function* (ctx:ToolCtx, site:string, now: number = nowSec()) {
  const counts=yield* coverageBySite(ctx,[site],now);
  return counts.get(site) ?? { questions:0,unassigned:0,recheck:0,needs_proof:0,supported:0 };
});
