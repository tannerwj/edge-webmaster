import { operation } from "../effects/program";
import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { integer, textField } from "../sites/validate";
import { observations } from "./answers";
import { positioning } from "./positioning";

export const positioningReport = operation(function* (ctx: ToolCtx, args: Args) {
  const site = yield* getSite(ctx, args);
  const { rows, next, recheck } = yield* observations(ctx, site, args);
  const brand = textField(args.brand, "Brand", 100);
  const limit = integer(args.limit ?? 15, 1, 50, "Limit");
  return {
    ...positioning(site, rows, brand, limit), recheck, limited: Boolean(next),
    methodology: "Latest 500 matching answers. Excludes answers needing a brand recheck. Only explicit tags and reviewed additional brands count. A repeated pattern spans two questions and two UTC dates. Missed means this brand was recommended without the site brand. Verify cited sources separately.",
  };
});
