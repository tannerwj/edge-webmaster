import type { ToolCtx } from "../registry";
import { getChange, getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { OpError, sha256Hex } from "../util";
import { actorName } from "./create";
import { DECISIONS, WORK_UPDATES, type TaskEventName, type TaskState } from "./model";
import { current, getTask } from "./read";

type Latest = Awaited<ReturnType<typeof load>>;
interface Transition {
  event: TaskEventName;
  state: TaskState;
  seconds?: number;
  session?: string;
  note?: string;
  evidence?: string;
  change?: string;
}

async function load(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const row = await current(ctx, site, args);
  const revision = integer(args.revision, 1, 1e12, "Task revision");
  if (row.revision !== revision) throw new OpError("This task changed. Read the latest revision before continuing.");
  return { ...row, site_revision: site.revision };
}

async function record(ctx: ToolCtx, t: Latest, edit: Transition) {
  const result = await ctx.env.DB.prepare(
    `UPDATE site_tasks SET state=?1,event=?2,actor=?3,actor_name=?4,revision=revision+1,updated_at=unixepoch(),
       owner=CASE WHEN ?1='claimed' THEN ?3 ELSE '' END,session_hash=?5,
       lease_until=CASE WHEN ?1='claimed' THEN unixepoch()+?6 ELSE 0 END,note=?7,evidence=?8,change_id=?9
     WHERE id=?10 AND site_url=?11 AND revision=?12
       AND EXISTS(SELECT 1 FROM sites WHERE site_url=?11 AND revision=?13)
       AND (?2 NOT IN ('release','block','submit','renew') OR (state='claimed' AND lease_until>unixepoch() AND owner=?3))
       AND (?2!='claim' OR ((state='open' OR (state='claimed' AND lease_until<=unixepoch()))
        AND (url='' OR NOT EXISTS(SELECT 1 FROM site_tasks x WHERE x.site_url=?11 AND x.url=site_tasks.url
          AND x.state='claimed' AND x.lease_until>unixepoch()))))
       AND (?2!='reopen' OR finding_id='' OR NOT EXISTS(SELECT 1 FROM site_tasks x WHERE x.site_url=?11 AND x.id!=?10
         AND x.finding_id=site_tasks.finding_id AND x.state NOT IN ('done','cancelled')))
     RETURNING id`,
  ).bind(edit.state, edit.event, ctx.tokenId, actorName(ctx), edit.session ?? "", edit.seconds ?? 0,
    edit.note ?? "", edit.evidence ?? "", edit.change ?? "", t.id, t.site_url, t.revision, t.site_revision).first();
  if (!result) throw new OpError("Task, lease or site changed, or another task holds this page or finding. Refresh before continuing.");
  return getTask(ctx, { site_url: t.site_url, id: t.id });
}

async function session(ctx: ToolCtx, task: Latest, args: Args) {
  const key = textField(args.session_id, "Session ID", 128, true);
  if (!/^[a-zA-Z0-9_.:-]{8,128}$/.test(key)) throw new OpError("Supply a unique session ID of 8–128 letters, digits, dots, colons, dashes or underscores.");
  return sha256Hex(JSON.stringify([ctx.tokenId, task.id, key]));
}

function seconds(args: Args) {
  return 60 * integer(args.lease_minutes ?? 30, 5, 120, "Lease duration");
}

export async function claimTask(ctx: ToolCtx, args: Args) {
  const task = await load(ctx, args);
  if (!task.ready) throw new OpError("This task or page is unavailable. List ready tasks and claim one current revision.");
  return record(ctx, task, { event: "claim", state: "claimed", seconds: seconds(args), session: await session(ctx, task, args) });
}

async function checkChange(ctx: ToolCtx, task: Latest, id: string) {
  if (!id) return;
  const change = await getChange(ctx, { site_url: task.site_url, id });
  if (task.url && !change.urls.includes(task.url)) throw new OpError("The change must include this task’s URL.");
}

export async function updateTask(ctx: ToolCtx, args: Args) {
  const task = await load(ctx, args);
  const hash = await session(ctx, task, args);
  if (!task.linked || !task.own || task.session_hash !== hash)
    throw new OpError("Only the original session with an active lease can update this task.");
  const event = choice(args.action, WORK_UPDATES);
  const note = textField(args.note, "Handoff note", 1000, event !== "renew");
  if (event === "renew") return record(ctx, task, { event, state: "claimed", seconds: seconds(args), session: hash, note });
  if (event === "release" || event === "block")
    return record(ctx, task, { event, state: event === "release" ? "open" : "blocked", note });
  const evidence = textField(args.evidence, "Verifiable evidence", 1200, true);
  const change = textField(args.change_id, "Change ID", 80);
  await checkChange(ctx, task, change);
  return record(ctx, task, { event, state: "review", note, evidence, change });
}

export function decisionState(action: typeof DECISIONS[number], state: TaskState): TaskState {
  if (action === "accept" && state === "review") return "done";
  if (action === "cancel" && state !== "cancelled" && state !== "done") return "cancelled";
  if (action === "reopen" && state !== "open") return "open";
  throw new OpError("That decision is unavailable for the current state.");
}

export async function decideTask(ctx: ToolCtx, args: Args) {
  if (!ctx.administrator) throw new OpError("Use the owner dashboard to decide.");
  const task = await load(ctx, args);
  const event = choice(args.action, DECISIONS);
  if (!task.linked && event !== "cancel") throw new OpError("Check the property mapping or cancel this task.");
  const state = decisionState(event, task.state);
  return record(ctx, task, { event, state, note: textField(args.note, "Decision note", 1000, true) });
}
