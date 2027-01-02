import * as Effect from "effect/Effect";
import { operation, type Steps } from "./effects/program";
import { googleConfigured, googleFetch } from "./google";
import type { AnalyticsChoices } from "./sites/model";
import type { Env } from "./registry";
import { isRecord, str } from "./util";

const unavailable: AnalyticsChoices = { accounts: [], notice: "Couldn’t list Analytics accounts. Test the Google connection or enter the parent account ID." };

// Owner surfaces only. Do not auto-select a parent from an incomplete list.
const accounts = operation(function* (env: Env): Steps<AnalyticsChoices> {
  if (!(yield* googleConfigured(env))) return { accounts: [], notice: "Connect Google to include Analytics setup." };
  const parents = new Map<string, string>();
  let token = "";
  for (let page = 0; page < 10; page++) {
    const url = new URL("https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    if (token) url.searchParams.set("pageToken", token);
    const data = yield* googleFetch(env, url.href);
    const summaries = data.accountSummaries ?? [];
    if (!Array.isArray(summaries)) return unavailable;
    for (const item of summaries) {
      if (!isRecord(item)) return unavailable;
      const id = /^accounts\/([1-9]\d{0,21})$/.exec(str(item.account))?.[1];
      if (!id) return unavailable;
      parents.set(id, str(item.displayName).replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, "").trim().slice(0, 120) || "Analytics");
    }
    token = str(data.nextPageToken);
    if (!token) break;
  }
  if (token) return unavailable;
  if (!parents.size) return { accounts: [], notice: "No accounts found. Give the connected Google identity access to Analytics." };
  return { accounts: Array.from(parents, ([id, name]) => ({ id, name })) };
});

export function analyticsChoices(env: Env) {
  return Effect.orElseSucceed(Effect.timeoutOrElse(accounts(env), {
    duration: 4000, orElse: () => Effect.succeed(unavailable),
  }), () => unavailable);
}
