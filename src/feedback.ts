import { operation, database, fail } from "./effects/program";
import { nowSec, OpError, str } from "./util";
import type { Env, ToolDef } from "./registry";

const bodyLimit = 16_000;
const types = ["bug", "feature", "praise", "question"];
const impacts = ["blocked", "worked_around", "completed"];
const detailsFields = {
  task: "What the caller was trying to do.",
  expected: "What the caller expected to happen.",
  actual: "What actually happened.",
  workaround: "How the caller continued, if applicable.",
};

export const feedbackTool: ToolDef = {
  name: "feedback_submit",
  namespace: "feedback",
  description: "Send a short note or a structured report to this deployment’s private maintainer inbox. Submit only text the user authorized. Never attach credentials, tool arguments or command history. Tell the user the receipt ID once accepted. Reuse submission_key if delivery is uncertain.",
  inputSchema: {
    type: "object",
    properties: {
      note: { type: "string", maxLength: 200, description: "A short note. Use this by itself for a question." },
      type: { type: "string", enum: types },
      title: { type: "string", maxLength: 200 },
      body: { type: "string", maxLength: bodyLimit, description: "Up to 16,000 characters. Plain text with headings, lists and line breaks is welcome." },
      ...Object.fromEntries(Object.entries(detailsFields).map(([key, description]) =>
        [key, { type: "string", maxLength: 1000, description }])),
      impact: { type: "string", enum: impacts },
      submission_key: { type: "string", maxLength: 128, description: "Caller-generated identifier for retries of this exact report." },
    },
    anyOf: [{ required: ["note"] }, { required: ["type", "title"] }],
  },
  write: true,
  handler: ({ env, tokenId }, args) => submitFeedback(env, tokenId, args),
};

function field(args: Record<string, unknown>, key: string, limit: number): string {
  const value = args[key];
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > limit) throw new OpError(`${key} must be plain text up to ${limit} characters.`);
  return value.trim();
}

function parseFeedback(args: Record<string, unknown>) {
  const note = field(args, "note", 200);
  if (note && (args.title !== undefined || args.type !== undefined)) throw new OpError("Use either a short note or a type and title.");
  const type = note ? "question" : str(args.type);
  const title = note || field(args, "title", 200);
  if (!types.includes(type) || !title) throw new OpError("Supply a note or choose a type and enter a title.");
  const body = field(args, "body", bodyLimit);
  const details = Object.fromEntries(Object.keys(detailsFields).map(key => [key, field(args, key, 1000)]).filter(([, value]) => value));
  const impact = field(args, "impact", 32);
  if (impact && !impacts.includes(impact)) throw new OpError("Choose blocked, worked_around or completed for impact.");
  if (impact) details.impact = impact;
  return { type, title, body, details: JSON.stringify(details), key: field(args, "submission_key", 128) || null };
}

function accepted(id: number) {
  return { id, status: "new", receipt: `feedback #${id}` };
}

export const submitFeedback = operation(function* (env: Env, actor: string, args: Record<string, unknown>) {
  const { type, title, body, details, key } = parseFeedback(args);
  const now = nowSec();
  const row = yield* database(() => env.DB.prepare(
    "INSERT INTO feedback (ts,role,message,type,title,details,submission_key) SELECT ?1,?2,?3,?4,?5,?6,?7 " +
    "WHERE (SELECT COUNT(*) FROM feedback WHERE role=?2 AND ts>?8)<10 " +
    "ON CONFLICT(role,submission_key) DO NOTHING RETURNING id",
  ).bind(now, actor, body, type, title, details, key, now - 3600).first<{ id: number }>());
  if (row) return accepted(row.id);
  const previous = key && (yield* database(() => env.DB.prepare(
    "SELECT id,message,type,title,details FROM feedback WHERE role=?1 AND submission_key=?2",
  ).bind(actor, key).first<{ id: number; message: string; type: string; title: string; details: string }>()));
  if (!previous) return yield* fail("Feedback limit reached. Try again later.");
  if (previous.type !== type || previous.title !== title || previous.message !== body || previous.details !== details) {
    return yield* fail("That submission key already belongs to a different report.");
  }
  return accepted(previous.id);
});
