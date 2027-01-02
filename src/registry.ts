import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { operation, type Failure, type Program, type Steps } from "./effects/program";
import type { AccessMode, Onboarding, SubmissionAccess } from "./sites/model";
import type { CredEnv } from "./creds";
import { isRecord } from "./util";

export interface Env extends CredEnv {
  ASSETS?: Fetcher;
  LOADER?: WorkerLoader;
  OAUTH_KV?: KVNamespace;
  MCP_MODE?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_ADMIN_AUD?: string;
  ACCESS_MCP_AUD?: string;
  PUBLIC_URL?: string;
}

export type { AccessMode };
export interface ToolCtx {
  administrator?: { identity: string; origin: string };
  agentName?: string;
  mode?: AccessMode;
  onboarding?: Onboarding;
  submissions?: SubmissionAccess;
  requestOrigin?: string;
  grants?: Record<string, string[]> | null;
  websiteVersion?: number;
  websiteAccess?: ReadonlyMap<string, { grants: Record<string, string[]>; scope: "read" | "write" }>;
  env: Env;
  tokenId: string;
  scope: "read" | "write";
}

export interface ToolDef {
  name: string;
  namespace: string;
  description: string;
  inputSchema: Record<string, unknown>;
  requiresCredential?: boolean;
  setup?: boolean;
  write: boolean;
  destructive?: boolean;
  unrestricted?: boolean;
  handler: (ctx: ToolCtx, args: Record<string, unknown>) => Program<unknown>;
}

export function connectorReads(namespace: string) {
  return (method: string, description: string, inputSchema: ToolDef["inputSchema"], handler: ToolDef["handler"]): ToolDef =>
    ({ name: namespace + "_" + method, namespace, description, inputSchema, handler, write: false });
}

export interface SetupField {
  key: string;
  label: string;
  type: "text" | "password" | "textarea" | "oauth";
  help?: string;
}

export type ConnectionStatus =
  | "not_connected"
  | "available"
  | "configured"
  | "connected"
  | "error"
  | "needs_sign_in";

export type PackAccess = "Read-only" | "Read + write actions";

export interface PackHealth {
  ok: boolean;
  verified?: boolean;
  detail: string;
  secondary?: string;
  count?: number | null;
  items?: string[];
}

export interface ConnectorPack {
  id: string;
  name: string;
  namespace: string;
  authType: "oauth" | "api-key" | "optional-key";
  blurb: string;
  provider: string;
  connectionId: "google" | "bing" | "pagespeed" | "indexnow" | "cloudflare" | "clarity";
  setupKind: "oauth-or-service-account" | "api-key" | "no-setup-optional-key";
  authLabel: string;
  access: PackAccess;
  examples: string[];
  recommendation: string;
  availableWithoutSetup?: boolean;
  setupFields: SetupField[];
  credentialsPresent: (env: Env) => Program<boolean>;
  health: (env: Env) => Program<PackHealth>;
  tools: ToolDef[];
}

export const isActiveStatus = (status: ConnectionStatus): boolean =>
  status === "connected" || status === "available";

export const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});

export const SITE_URL = {
  type: "string",
  description: "Property exactly as listed, e.g. sc-domain:example.com or https://example.com/",
};

export interface PackStatus {
  pack: ConnectorPack;
  configured: boolean;
  credentialsPresent: boolean;
  status: ConnectionStatus;
  statusDetail: string;
  health: PackHealth | null;
  failure?: Failure;
  checked: boolean;
  advertise: boolean;
  hasAccess: boolean;
}

export interface PackStatusOptions {
  checkHealth?: boolean;
}

export const packStatus = operation(function* (env: Env, pack: ConnectorPack, opts: PackStatusOptions = {}): Steps<PackStatus> {
  const credentialsPresent = yield* Effect.orElseSucceed(pack.credentialsPresent(env), () => false);
  const available = Boolean(pack.availableWithoutSetup);
  let status: ConnectionStatus;
  let statusDetail: string;
  let health: PackHealth | null = null;
  let failure: Failure | undefined;
  let checked = false;
  if (!credentialsPresent && available) {
    status = "available";
    statusDetail = "Available without setup.";
  } else if (!credentialsPresent) {
    status = "not_connected";
    statusDetail = "Not connected yet.";
  } else if (!opts.checkHealth) {
    status = "configured";
    statusDetail = "Credentials saved; not verified yet.";
  } else {
    checked = true;
    const result = yield* Effect.result(pack.health(env));
    if (Result.isFailure(result)) {
      failure = result.failure;
      health = { ok: false, detail: failure.message };
    } else health = result.success;
    if (health.verified === false) checked = false;
    status = health.ok ? checked ? "connected" : "configured" : "error";
    statusDetail = health.detail;
  }
  const advertise = available || credentialsPresent;
  return {
    pack,
    configured: credentialsPresent || available,
    credentialsPresent,
    status,
    statusDetail,
    health,
    failure,
    checked,
    advertise,
    hasAccess: advertise,
  };
});

export function packStatuses(env: Env, packs: ConnectorPack[], opts: PackStatusOptions = {}) {
  return Effect.forEach(packs, pack => packStatus(env, pack, opts), { concurrency: 4 });
}

export function liveTools(statuses: PackStatus[]): ToolDef[] {
  return statuses.flatMap(s => s.pack.tools.filter(t => t.setup || (s.advertise && (!t.requiresCredential || s.credentialsPresent))));
}

function relevance(tool: ToolDef, query: string, terms: string[]) {
  const method = tool.name.slice(tool.namespace.length + 1);
  if (tool.name === query) return 10000;
  if (method === query) return 8000;
  if (tool.namespace === query) return 5000;
  const description = tool.description.toLowerCase();
  const inName = terms.filter(t => tool.name.includes(t)).length;
  const hits = terms.filter(t => tool.name.includes(t) || description.includes(t)).length;
  if (!hits) return 0;
  return (hits === terms.length ? 2000 : 0) + hits * 10 + inName * 5 + (tool.name.includes(query) ? 50 : 0);
}

export function searchTools(tools: ToolDef[], query: string, limit = 20): ToolDef[] {
  const key = query.toLowerCase().trim().replace(/\(\s*\)$/, "").replaceAll(".", "_");
  const terms = [...new Set(key.split(/\s+/).filter(Boolean))];
  if (!terms.length) return tools.slice(0, limit);
  return tools.map(tool => ({ tool, score: relevance(tool, key, terms) }))
    .filter(s => s.score > 0).sort((a, b) => b.score - a.score)
    .slice(0, limit).map(s => s.tool);
}

export function toolForProxy(tools: ToolDef[], namespace: string, method: string): ToolDef | undefined {
  return tools.find((t) => t.name === `${namespace}_${method}`);
}

function typeOf(schema: unknown): string {
  if (!isRecord(schema)) return "unknown";
  if (schema.type === "array") return typeOf(schema.items) + "[]";
  if (schema.type === "integer") return "number";
  if (schema.type === "object") return "Record<string,unknown>";
  return typeof schema.type === "string" ? schema.type : "unknown";
}

function signature(tool: ToolDef) {
  const method = tool.name.slice(tool.namespace.length + 1);
  const props = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
  const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : [];
  const fields = required.map(k => k + ":" + typeOf(props[k])).join(",");
  const effect = tool.destructive ? "Destructive" : tool.name === "sites_run_approved" ? "Paid" : tool.write ? "Write" : "Read";
  return `${method}(args:{${fields}}):${effect};`;
}

export function toolDeclarations(tools: ToolDef[]): string {
  const byNs = new Map<string, string[]>();
  for (const tool of tools) {
    const list = byNs.get(tool.namespace) ?? [];
    list.push(signature(tool));
    byNs.set(tool.namespace, list);
  }
  return [...byNs.entries()].map(([ns, decls]) => `declare const ${ns}: {\n${decls.join("\n")}\n};`).join("\n");
}
