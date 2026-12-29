import * as Effect from "effect/Effect";
import { operation, database, sha256Hex, fail } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getChange, getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { OpError } from "../util";
import { actorName } from "./create";
import { DECISIONS, WORK_UPDATES, type TaskEventName, type TaskState } from "./model";
import { current, getTask } from "./read";

type Latest = Effect.Success<ReturnType<typeof load>>;
interface Transition {
  event: TaskEventName;
  state: TaskState;
  seconds?: number;
  session?: string;
  note?: string;
  evidence?: string;
  change?: string;
}

const load = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const row = yield* current(ctx, site, args);
  const revision = integer(args.revision, 1, 1e12, "Task revision");
  if (row.revision !== revision) return yield* fail("This task changed. Read the latest revision before continuing.");
  return { ...row, site_revision: site.revision };
});

const record = operation(function* (ctx: ToolCtx, t: Latest, edit: Transition) {
  const result = yield* database(() => ctx.env.DB.prepare(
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
    edit.note ?? "", edit.evidence ?? "", edit.change ?? "", t.id, t.site_url, t.revision, t.site_revision).first());
  if (!result) return yield* fail("Task, lease or site changed, or another task holds this page or finding. Refresh before continuing.");
  return yield* getTask(ctx, { site_url: t.site_url, id: t.id });
});

const session = operation(function* (ctx: ToolCtx, task: Latest, args: Args) {
  const key = textField(args.session_id, "Session ID", 128, true);
  if (!/^[a-zA-Z0-9_.:-]{8,128}$/.test(key)) return yield* fail("Supply a unique session ID of 8–128 letters, digits, dots, colons, dashes or underscores.");
  return yield* sha256Hex(JSON.stringify([ctx.tokenId, task.id, key]));
});

function seconds(args: Args) {
  return 60 * integer(args.lease_minutes ?? 30, 5, 120, "Lease duration");
}

export const claimTask = operation(function* (ctx: ToolCtx, args: Args) {
  const task = yield* load(ctx, args);
  if (!task.ready) return yield* fail("This task or page is unavailable. List ready tasks and claim one current revision.");
  return yield* record(ctx, task, { event: "claim", state: "claimed", seconds: seconds(args), session: yield* session(ctx, task, args) });
});

const checkChange = operation(function* (ctx: ToolCtx, task: Latest, id: string) {
  if (!id) return;
  const change = yield* getChange(ctx, { site_url: task.site_url, id });
  if (task.url && !change.urls.includes(task.url)) return yield* fail("The change must include this task’s URL.");
});

export const updateTask = operation(function* (ctx: ToolCtx, args: Args) {
  const task = yield* load(ctx, args);
  const hash = yield* session(ctx, task, args);
  if (!task.linked || !task.own || task.session_hash !== hash)
    return yield* fail("Only the original session with an active lease can update this task.");
  const event = choice(args.action, WORK_UPDATES);
  const note = textField(args.note, "Handoff note", 1000, event !== "renew");
  if (event === "renew") return yield* record(ctx, task, { event, state: "claimed", seconds: seconds(args), session: hash, note });
  if (event === "release" || event === "block")
    return yield* record(ctx, task, { event, state: event === "release" ? "open" : "blocked", note });
  const evidence = textField(args.evidence, "Verifiable evidence", 1200, true);
  const change = textField(args.change_id, "Change ID", 80);
  yield* checkChange(ctx, task, change);
  return yield* record(ctx, task, { event, state: "review", note, evidence, change });
});

export function decisionState(action: typeof DECISIONS[number], state: TaskState): TaskState {
  if (action === "accept" && state === "review") return "done";
  if (action === "cancel" && state !== "cancelled" && state !== "done") return "cancelled";
  if (action === "reopen" && state !== "open") return "open";
  throw new OpError("That decision is unavailable for the current state.");
}

export const decideTask = operation(function* (ctx: ToolCtx, args: Args) {
  if (!ctx.administrator) return yield* fail("Use the owner dashboard to decide.");
  const task = yield* load(ctx, args);
  const event = choice(args.action, DECISIONS);
  if (!task.linked && event !== "cancel") return yield* fail("Check the property mapping or cancel this task.");
  const state = decisionState(event, task.state);
  return yield* record(ctx, task, { event, state, note: textField(args.note, "Decision note", 1000, true) });
});
