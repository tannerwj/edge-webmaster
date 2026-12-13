import type { Env } from "../registry";
import { audit } from "../store";
import { isRecord, json, OpError } from "../util";
import { siteTools } from "./tools";

export async function readJson(req: Request, limit = 256 * 1024): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new OpError("Provide a request body.");
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new OpError("Request too large. Send a smaller batch.");
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof OpError) throw error;
    throw new OpError("Use a valid JSON request.");
  } finally { await reader.cancel().catch(() => undefined); }
}

export async function workspaceRequest(req: Request, env: Env, ctx: ExecutionContext, actor: string) {
  const url = new URL(req.url);
  const origin = req.headers.get("origin");
  if (req.method !== "POST" || (origin && origin !== url.origin) ||
      req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return json({ error: "Use a same-origin JSON POST." }, 403);
  const name = url.pathname.slice("/api/workspace/".length);
  const tool = siteTools.find(t => t.name === "sites_" + name);
  if (!tool) return json({ error: "Unknown workspace operation." }, 404);
  try {
    const args = await readJson(req);
    if (!isRecord(args)) throw new OpError("Use a JSON object.");
    const result = await tool.handler({ env, scope: "write", tokenId: "dashboard" }, args);
    if (tool.write) audit(ctx, env, actor, tool.name, "");
    return json(result, 200, { "cache-control": "no-store" });
  } catch (error) {
    if (error instanceof OpError) return json({ error: error.message }, 400);
    console.error("Workspace request failed", { operation: name, kind: error instanceof Error ? error.name : "unknown" });
    return json({ error: "The workspace could not complete the request. Check the database migrations and try again." }, 500);
  }
}
