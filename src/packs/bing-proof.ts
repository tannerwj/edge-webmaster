import * as Effect from "effect/Effect";
import { readText, request } from "../effects/http";
import { bodyIO, operation, type Steps } from "../effects/program";

type Finding = "missing" | "mismatch" | "matches" | "present" | "unknown";

const advice: Record<Finding, string> = {
  missing: "Publish the Bing tag in the initial HTML head, including prerendered pages. Refresh prerender and edge caches before retrying.",
  mismatch: "The published tag differs from this site's proof. Check the tag and refresh prerender and edge caches.",
  matches: "The public tag matches here. Check the cached and crawler-facing homepage, allow propagation, then retry verification.",
  present: "A tag is present. Check its value against the Bing proof, then retry verification.",
  unknown: "Check that the exact public homepage serves HTML with the tag in its head, without redirects or a sign-in challenge.",
};

const inspect = operation(function* (html: string, expected: string): Steps<Finding> {
  let found = false;
  let matches = false;
  const rewriter = new HTMLRewriter().on("head meta", {
    element(tag) {
      if (tag.getAttribute("name")?.toLowerCase() !== "msvalidate.01") return;
      found = true;
      if (expected && tag.getAttribute("content")?.trim().toLowerCase() === expected.toLowerCase()) matches = true;
    },
  });
  yield* bodyIO(() => rewriter.transform(new Response(html)).text());
  return matches ? "matches" : !found ? "missing" : expected ? "mismatch" : "present";
});

const check = operation(function* (response: Response, expected: string) {
  const cache = response.headers.get("cf-cache-status") ?? "";
  const age = response.headers.get("age") ?? "";
  const html = response.ok && /^text\/html\b/i.test(response.headers.get("content-type") ?? "");
  const page = html ? yield* Effect.orElseSucceed(readText(response, 2 * 1024 * 1024), () => null) : null;
  const meta_tag: Finding = page === null ? "unknown" : yield* inspect(page, expected);
  return { status: response.status, meta_tag, next_step: advice[meta_tag],
    ...(/^(HIT|MISS|BYPASS|DYNAMIC|EXPIRED|STALE|REVALIDATED|UPDATING)$/.test(cache) && { cache }),
    ...(/^\d{1,9}$/.test(age) && { age_seconds: Number(age) }) };
});

export const homepageProof = operation(function* (url: string, expected: string) {
  const result = yield* Effect.orElseSucceed(request(url, { redirect: "manual", headers: { accept: "text/html" } },
    response => check(response, expected), 5000), () => ({ status: null, meta_tag: "unknown", next_step: advice.unknown }));
  return { url, source: "Independent Edge Webmaster homepage check. Bing did not report the page it fetched.", ...result };
});
