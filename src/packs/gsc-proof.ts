import * as Effect from "effect/Effect";
import { deadline, providerJson, request } from "../effects/http";
import { operation, type Program } from "../effects/program";
import { isRecord, str } from "../util";

const help = {
  missing: "Publish the Google TXT at this exact name, preserve other records and wait for propagation.",
  mismatch: "A different Google proof is visible. Check the proof for this connection without removing other TXT records.",
  matches: "The expected TXT is visible here. Allow time for Google's verification cache to update, then retry.",
  unknown: "The public check was inconclusive. Check the exact name with another resolver before retrying.",
};

function observed(name: string, reply: unknown, token: string) {
  if (!isRecord(reply) || reply.TC === true || (reply.Status !== 0 && reply.Status !== 3) ||
      (reply.Answer !== undefined && !Array.isArray(reply.Answer))) return null;
  const answers: unknown[] = reply.Answer ?? [];
  const records = answers.flatMap(r => isRecord(r) && r.type === 16 && str(r.name).toLowerCase().replace(/\.$/, "") === name
    ? [str(r.data).replace(/^"|"$/g, "").replace(/"\s*"/g, "")] : []);
  const proofs = records.filter(r => r.startsWith("google-site-verification="));
  const status: keyof typeof help = !proofs.length ? "missing" : !token ? "unknown" : proofs.includes(token) ? "matches" : "mismatch";
  return { status, txt_count: records.length, google_txt_count: proofs.length } as const;
}

// Only the name goes to the resolver. Neither TXT contents nor resolver errors leave this check.
export const dnsProof = operation(function* (name: string, expected: Program<string>) {
  const lookup = request("https://dns.google/resolve?" + new URLSearchParams({ name, type: "TXT" }), {},
    response => response.ok ? providerJson(response, "DNS", 128 * 1024) : Effect.succeed(null), 5000);
  const [reply, token] = yield* Effect.all([Effect.orElseSucceed(lookup, () => null),
    Effect.orElseSucceed(deadline(expected, 5000), () => "")], { concurrency: 2 });
  const result = observed(name, reply, token);
  const status = result?.status ?? "unknown";
  return { name, resolver: "Google Public DNS", ...result, status,
    proof_found: status === "unknown" ? null : status === "matches", next_step: help[status] };
});
