import * as Effect from "effect/Effect";
import { operation, program } from "../effects/program";
import { openSecret } from "../creds";
import { providerJson, request } from "../effects/http";
import { isRecord, OpError, str, strList } from "../util";
import { canonicalSource } from "./extract";
import type { Engine, Prompt } from "./model";

const endpoints: Record<Engine, string> = {
  OpenAI: "https://api.openai.com/v1/responses",
  Perplexity: "https://api.perplexity.ai/v1/agent",
};

function objects(value: unknown) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function annotations(content: Record<string, unknown>[]) {
  return content.flatMap(part => objects(part.annotations))
    .filter(a => a.type === "url_citation").map(a => str(a.url));
}

function referenced(answer: string, results: Record<string, unknown>[]) {
  const references = new Set([...answer.matchAll(/\[(\d+(?:,\s*\d+)*)\]/g)]
    .flatMap(m => m[1]!.split(",").map(Number)));
  return results.filter(r => typeof r.id === "number" && references.has(r.id)).map(r => str(r.url));
}

function sourceLinks(raw: string[]) {
  const urls = new Set<string>();
  for (const link of raw) {
    try { urls.add(canonicalSource(link)); } catch { continue; }
  }
  return [...urls];
}

function searches(output: Record<string, unknown>[]) {
  return [...new Set(output.flatMap(item => {
    if (item.type === "search_results") return strList(item.queries);
    if (item.type !== "web_search_call" || !isRecord(item.action)) return [];
    return [str(item.action.query), ...strList(item.action.queries)];
  }).map(q => q.trim()).filter(q => q && q.length <= 400))].slice(0, 30);
}

export function parseResponse(data: unknown, engine: Engine) {
  if (!isRecord(data) || data.error || (data.status && data.status !== "completed")) throw new Error("Incomplete answer");
  const output = objects(data.output);
  const content = output.filter(v => v.type === "message" && (!v.role || v.role === "assistant"))
    .flatMap(item => objects(item.content)).filter(v => v.type === "output_text");
  const answer = content.map(v => str(v.text)).join("\n\n").trim();
  if (!answer) throw new Error("Missing answer");
  const results = output.filter(v => v.type === "search_results").flatMap(v => objects(v.results));
  const links = engine === "Perplexity" ? referenced(answer, results) : [];
  return { answer, citations: sourceLinks([...annotations(content), ...links]), searches: searches(output) };
}

function requestBody(engine: Engine, model: string, prompt: Pick<Prompt, "question" | "market" | "language">) {
  const context = [prompt.market && "Market: " + prompt.market, prompt.language && "Language: " + prompt.language].filter(Boolean);
  const instructions = ["Use web search to answer the question. Give a concise, evidence-based answer with citations.",
    engine === "Perplexity" && "Cite each supporting search result by its numeric ID in brackets, like [1].", ...context];
  return JSON.stringify({
    model, input: prompt.question, instructions: instructions.filter(Boolean).join("\n"), store: false,
    tools: [{ type: "web_search" }], max_output_tokens: 1800,
    ...(engine === "OpenAI" ? { max_tool_calls: 3 } : { max_steps: 3 }),
  });
}

export class EngineFailure extends OpError {}

export const askEngine = operation(function* (env: object, engine: Engine, model: string, secret: string, prompt: Pick<Prompt, "question" | "market" | "language">) {
  const key = yield* openSecret(env, secret);
  return yield* request(endpoints[engine], {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: requestBody(engine, model, prompt),
  }, response => program(function* () {
    if (!response.ok) return yield* Effect.fail(new EngineFailure("The provider returned HTTP " + response.status + ". Check your key, model and quota."));
    const value = yield* providerJson(response, "Answer provider", 2 * 1024 * 1024);
    return yield* Effect.try({
      try: () => parseResponse(value, engine),
      catch: () => new OpError("The provider returned an incomplete answer."),
    });
  }), 60_000);
});
