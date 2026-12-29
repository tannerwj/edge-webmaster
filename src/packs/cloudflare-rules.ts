import { operation, fail } from "../effects/program";
import { isRecord, OpError, str } from "../util";
import type { cloudflareCall, cloudflareZoneId, cloudflareZoneTool } from "./cloudflare";

const PHASE = "http_request_firewall_custom";
const PREFIX = "edge_webmaster_crawler_";
const crawlers = [
  "GPTBot", "ChatGPT-User", "OAI-SearchBot", "ClaudeBot", "Claude-SearchBot", "Claude-User",
  "PerplexityBot", "Perplexity-User", "Google-CloudVertexBot", "Bytespider", "CCBot",
  "meta-externalagent", "meta-externalfetcher", "FacebookBot", "Applebot", "Amazonbot",
  "DuckAssistBot", "MistralAI-User",
];

function providerId(item: Record<string, unknown>, type: string) {
  const id = str(item.id);
  if (!/^[a-f0-9]{32}$/i.test(id)) throw new OpError(`Cloudflare did not return a valid ${type} ID.`);
  return id;
}

function ruleFor(crawler: string) {
  return {
    ref: PREFIX + crawler.toLowerCase().replaceAll("-", "_"),
    description: `Edge Webmaster crawler block: ${crawler}`,
    expression: `http.user_agent contains "${crawler}"`,
    action: "block",
    enabled: true,
  };
}

function managedRules(result: unknown) {
  if (result === null) return [];
  if (!isRecord(result)) throw new OpError("Cloudflare did not return the WAF ruleset.");
  if (result.rules === undefined) return [];
  if (!Array.isArray(result.rules)) throw new OpError("Cloudflare did not return the WAF rule list.");
  return result.rules.filter(isRecord).filter(r => str(r.ref).startsWith(PREFIX));
}

export function crawlerRuleTools(tool: typeof cloudflareZoneTool, zoneId: typeof cloudflareZoneId, call: typeof cloudflareCall) {
  const entrypoint = operation(function* (env: Parameters<typeof call>[0], site: unknown) {
    const base = `/zones/${yield* zoneId(env, site)}/rulesets`;
    const { result } = yield* call(env, `${base}/phases/${PHASE}/entrypoint`, "GET", undefined, true);
    return { base, result, rules: managedRules(result) };
  });
  return [
    tool("list_crawler_blocks", "List Edge Webmaster's individual AI crawler blocks. These match reported user agents. Cloudflare dashboard and other WAF rules can impose additional blocks.",
      operation(function* ({ env }, args) {
        const { rules } = yield* entrypoint(env, args.site_url);
        return { supported_crawlers: crawlers, rules };
      })),
    tool("set_crawler_block", "Add or remove an Edge Webmaster WAF block for a named AI crawler. Removing the rule leaves all other crawler policies in effect.",
      operation(function* ({ env }, args) {
        const crawler = str(args.crawler);
        if (!crawlers.includes(crawler) || typeof args.blocked !== "boolean") return yield* fail("Select a supported crawler and supply blocked as true or false.");
        const rule = ruleFor(crawler);
        const { base, result, rules } = yield* entrypoint(env, args.site_url);
        const existing = rules.find(item => item.ref === rule.ref);
        if (isRecord(result)) {
          const path = `${base}/${providerId(result, "ruleset")}/rules`;
          if (existing && !args.blocked) yield* call(env, `${path}/${providerId(existing, "rule")}`, "DELETE");
          if (!existing && args.blocked) yield* call(env, path, "POST", rule);
          if (existing && args.blocked && (existing.enabled === false || existing.expression !== rule.expression || existing.action !== rule.action)) {
            yield* call(env, `${path}/${providerId(existing, "rule")}`, "PATCH", rule);
          }
        } else if (args.blocked) {
          yield* call(env, base, "POST", { name: "Zone custom rules", kind: "zone", phase: PHASE, rules: [rule] });
        }
        return { crawler, blocked_by_edge_webmaster: args.blocked };
      }), { crawler: { type: "string", enum: crawlers }, blocked: { type: "boolean" } }, true, ["site_url", "crawler", "blocked"]),
  ];
}
