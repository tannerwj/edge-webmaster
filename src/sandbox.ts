import * as Effect from "effect/Effect";
import * as Cause from "effect/Cause";
import * as Result from "effect/Result";
import { executionError } from "./execution-error";
import { publicMessage, runRequest } from "./effects/worker";
import { operation, platform, fail, type Steps } from "./effects/program";
import type { Grants } from "./grants";
import { PACKS } from "./packs";
import { WorkerEntrypoint } from "cloudflare:workers";
import { toolForProxy } from "./registry";
import type { AccessMode, Env } from "./registry";
import type { Onboarding, SubmissionAccess } from "./sites/model";
import { liveToolsFor } from "./runtime";
import { setupHint } from "./provisioning/access";
import { tokenStillActive, trackCall } from "./store";
import { isRecord } from "./util";

interface SandboxProps {
  readOnly?: boolean;
  onboarding?: Onboarding;
  submissions?: SubmissionAccess;
  requestOrigin?: string;
  agentName?: string;
  mode?: AccessMode;
  tokenId: string;
  scope: "read" | "write";
  grants?: Grants | null;
}

export const EXECUTE_WALL_SECONDS = 90;
const NAMESPACES = ["sites", ...PACKS.map((pack) => pack.namespace)];
const PROXY_PARAMETERS = NAMESPACES.join(", ");

export class WebmasterCodeSandbox extends WorkerEntrypoint<Env> {
  callTool(namespace: string, method: string, args: Record<string, unknown>) {
    const call = dispatch(this.env, this.ctx.props as SandboxProps, namespace, method, args);
    return runRequest(Effect.catchCause(call, cause =>
      Effect.fail(new Error(publicMessage(Cause.squash(cause), "The tool could not complete the request.")))));
  }
}

const dispatch = operation(function* (env: Env, props: SandboxProps, namespace: string, method: string, args: Record<string, unknown>) {
  if (!props?.tokenId) return yield* fail("credential rejected");
  // Props are issued by the parent Worker for this authenticated execute request.
  const active = props.tokenId.startsWith("access:")
    ? { id: props.tokenId, scope: "read" as const, grants: null, mode: "direct" as const }
    : props.tokenId.startsWith("oauth:")
      ? { id: props.tokenId, scope: props.scope, grants: props.grants, mode: props.mode, onboarding: props.onboarding, submissions: props.submissions }
      : yield* tokenStillActive(env, props.tokenId);
  if (!active) return yield* fail("credential rejected");
  const tools = yield* liveToolsFor(env, active.grants, active.mode, active);
  const tool = toolForProxy(tools, namespace, method);
  if (!tool) return yield* fail("Unknown or unconfigured tool: " + namespace + "." + method + ". " +
    (setupHint(namespace + "_" + method) || "Check this grant and the connector in setup."));
  const scope = props.scope === "read" ? "read" : active.scope;
  if (tool.write && props.readOnly) return yield* fail(tool.name + " is a write. Remove read_only to request changes.");
  if (tool.write && scope !== "write") return yield* fail(tool.name + " requires write access. This connection is read-only.");
  return yield* tool.handler({ env, tokenId: active.id, agentName: props.agentName, scope, requestOrigin: props.requestOrigin }, args ?? {});
});

const BOOTSTRAP = `
import { WorkerEntrypoint } from "cloudflare:workers";
import { run } from "./user-code.js";
export class Agent extends WorkerEntrypoint {
  async run() {
    const BRIDGE = this.env.BRIDGE;
    const logs = [];
    const toolCalls = [];
    let started = 0;
    let logChars = 0;
    const fmt = (a) => {
      if (typeof a === "string") return a.slice(0, 2000);
      try { return JSON.stringify(a).slice(0, 2000); } catch (e) { return String(a).slice(0, 2000); }
    };
    const captureLog = (line) => {
      if (logs.length >= 100 || logChars >= 32768) return;
      const text = line.slice(0, Math.min(2000, 32768 - logChars));
      logs.push(text);
      logChars += text.length;
    };
    const capture = {
      log(...a) { captureLog(a.map(fmt).join(" ")); },
      info(...a) { captureLog(a.map(fmt).join(" ")); },
      warn(...a) { captureLog("WARN: " + a.map(fmt).join(" ")); },
      error(...a) { captureLog("ERROR: " + a.map(fmt).join(" ")); },
    };
    const makeProxy = (namespace) => new Proxy({}, {
      get(t, name) {
        if (name === "then") return undefined;
        const method = String(name);
        return async (args) => {
          if (started >= 50) throw new Error("execute tool-call limit reached");
          started++;
          const t0 = Date.now();
          try {
            const r = await BRIDGE.callTool(namespace, method, args || {});
            toolCalls.push({ tool: namespace + "_" + method, ms: Date.now() - t0 });
            return r;
          } catch (e) {
            toolCalls.push({ tool: namespace + "_" + method, ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 500) });
            throw e;
          }
        };
      },
    });
    const api = {};
    for (const ns of ${JSON.stringify(NAMESPACES)}) api[ns] = makeProxy(ns);
    let outcome;
    try {
      const value = await run(api, capture);
      let out = null; let omitted = false;
      try {
        const serialized = JSON.stringify(value);
        if (serialized && serialized.length > 32768) throw new Error("result too large");
        out = serialized === undefined ? null : JSON.parse(serialized);
      } catch (e) { omitted = true; }
      outcome = { ok: true, value: out, logs, toolCalls, omitted };
    } catch (e) {
      outcome = { ok: false, error: String((e && e.message) || e).slice(0, 2000), logs, toolCalls };
    }
    return outcome;
  }
}
`;

interface Outcome {
  ok: boolean;
  omitted?: boolean;
  value?: unknown;
  error?: string;
  logs: unknown[];
  toolCalls: { tool: string; ms: number; error?: string }[];
}

function parseOutcome(v: unknown): Outcome {
  if (!isRecord(v)) return { ok: false, error: "sandbox returned nothing", logs: [], toolCalls: [] };
  const calls = Array.isArray(v.toolCalls) ? v.toolCalls : [];
  return {
    ok: v.ok === true,
    omitted: v.omitted === true,
    value: v.value,
    ...(typeof v.error === "string" ? { error: v.error } : {}),
    logs: Array.isArray(v.logs) ? v.logs : [],
    toolCalls: calls.flatMap((tc: unknown) =>
      isRecord(tc) && typeof tc.tool === "string" && typeof tc.ms === "number"
        ? [{ tool: tc.tool, ms: tc.ms, ...(typeof tc.error === "string" ? { error: tc.error } : {}) }]
        : [],
    ),
  };
}

type WaitCtx = Pick<ExecutionContext, "waitUntil"> & { exports?: unknown };

export const runExecute = operation(function* (env: Env, ctx: WaitCtx, code: string, auth: SandboxProps): Steps<{ content: { type: string; text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }> {
  const started = Date.now();
  const failed = operation(function* (text: string) {
    yield* trackCall(ctx, env, "execute", started, text.slice(0, 200), auth.tokenId);
    return { content: [{ type: "text", text }], isError: true };
  });
  const interrupted = operation(function* (cause: unknown, starting: boolean = false) {
    const response = executionError(cause, starting, auth.scope === "read" || auth.readOnly);
    const { code, reference } = response.structuredContent;
    yield* trackCall(ctx, env, "execute", started, code + " " + reference, auth.tokenId);
    return response;
  });
  if (!code.trim()) return yield* failed("Error: code is required.");
  if (code.length > 200_000) return yield* failed("Error: code exceeds 200KB.");
  if (!env.LOADER) return yield* failed("Error: the code-execution sandbox is not configured on this worker.");
  const sandboxExport = isRecord(ctx.exports) ? ctx.exports.WebmasterCodeSandbox : undefined;
  if (typeof sandboxExport !== "function") return yield* failed("Error: sandbox entrypoint unavailable.");
  let worker: WorkerStub;
  try {
    const props = auth;
    const bridge: unknown = Reflect.apply(sandboxExport, undefined, [{ props }]);
    worker = env.LOADER.load({
      compatibilityDate: "2026-10-06",
      mainModule: "bootstrap.js",
      modules: {
        "bootstrap.js": BOOTSTRAP,
        "user-code.js": `export async function run({ ${PROXY_PARAMETERS} }, console) {\n${code}\n}`,
      },
      env: { BRIDGE: bridge },
      globalOutbound: null,
    });
  } catch (e) {
    return yield* interrupted(e, true);
  }
  const run = platform(() => {
    const entry = worker.getEntrypoint("Agent", { limits: { cpuMs: 1000, subRequests: 50 } });
    return (entry as unknown as { run(): Promise<unknown> }).run();
  });
  const result = yield* Effect.result(Effect.timeoutOrElse(run, {
    duration: EXECUTE_WALL_SECONDS * 1000,
    orElse: () => fail("execution timed out after " + EXECUTE_WALL_SECONDS + "s"),
  }));
  if (Result.isFailure(result)) return yield* interrupted(result.failure);
  const r = parseOutcome(result.success);
  return yield* finishExecution(env, ctx, r, auth, started);
});

const finishExecution = operation(function* (env: Env, ctx: WaitCtx, r: Outcome, auth: SandboxProps, started: number) {
  const sensitive = r.toolCalls.some(tc => ["gsc_get_verification_proof", "gsc_publish_verification_txt", "bing_add_site", "indexnow_prepare_site", "indexnow_verify_site"].includes(tc.tool));
  if (sensitive) r.logs = [];
  for (const tc of r.toolCalls) {
    if (!/^[a-z0-9_]{1,80}$/.test(tc.tool)) continue;
    yield* trackCall(ctx, env, tc.tool, Date.now() - tc.ms, tc.error && sensitive ? "Setup step failed." : tc.error ?? null, auth.tokenId);
  }
  if (!r.ok) {
    const message = sensitive && !r.toolCalls.some(tc => tc.error === r.error) ? "Verification script failed. Check sites.readiness." : r.error;
    yield* trackCall(ctx, env, "execute", started, "Execution failed.", auth.tokenId);
    return { content: [{ type: "text", text: "Error: " + (message ?? "unknown error") }], isError: true,
      structuredContent: { code: "script_failed", retryable: false, retry_policy: "inspect_error", execution_state: "started" } };
  }
  yield* trackCall(ctx, env, "execute", started, null, auth.tokenId);
  return executeResult(r);
});

function executeResult(r: Outcome) {
  const warning = "Result omitted. Return serializable data up to 32768 characters. Completed writes may have taken effect. Check receipts before retrying.";
  const structuredContent = { value: r.value, logs: r.logs, toolCalls: r.toolCalls,
    ...(r.omitted ? { omitted: true, warning } : {}) };
  return { content: [{ type: "text", text: JSON.stringify(structuredContent, null, 2) }], structuredContent };
}
