import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { operation, program } from "../effects/program";
import { taskAdministration } from "../tasks/tools";
import { clarityAdministration } from "../clarity/admin";
import { actionAdministration } from "../actions/tools";
import { engineAdministration } from "../visibility/permissions";
import { readObject } from "../read-json";
import type { Env } from "../registry";
import { audit } from "../store";
import { json, OpError } from "../util";
import { siteTools } from "./tools";

export const workspaceRequest = operation(function* (req: Request, env: Env, ctx: ExecutionContext, actor: string) {
  const url = new URL(req.url);
  const origin = req.headers.get("origin");
  if (req.method !== "POST" || (origin && origin !== url.origin) ||
      req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return json({ error: "Use a same-origin JSON POST." }, 403);
  const name = url.pathname.slice("/api/workspace/".length);
  const tool = [...siteTools, ...engineAdministration, ...actionAdministration, ...clarityAdministration, ...taskAdministration].find(t => t.name === "sites_" + name);
  if (!tool) return json({ error: "Unknown workspace operation." }, 404);
  const args = yield* readObject(req);
  const work = program(function* () {
    const result = yield* tool.handler({ env, scope: "write", tokenId: "dashboard", administrator: { identity: actor, origin: url.origin } }, args);
    if (tool.write) {
      const detail = name.endsWith("_action") && typeof args.id === "string" ? args.id : "";
      yield* audit(ctx, env, actor, tool.name, detail);
    }
    return json(result, 200, { "cache-control": "no-store" });
  });
  return yield* Effect.matchCause(work, { onSuccess: response => response, onFailure: cause => {
    const error = Cause.squash(cause);
    if (error instanceof OpError) return json({ error: error.message }, 400);
    console.error("Workspace request failed", { operation: name, kind: error instanceof Error ? error.name : "unknown" });
    return json({ error: "The workspace could not complete the request. Check the database migrations and try again." }, 500);
  } });
});
