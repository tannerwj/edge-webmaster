import * as Effect from "effect/Effect";
import { OpError } from "../util";

type Lifetime = Pick<ExecutionContext, "waitUntil">;

// Only native Worker and OAuth callbacks start the runtime. Detached work
// belongs to waitUntil so it can finish after the response is returned.
export function runRequest<A, E>(work: Effect.Effect<A, E>, signal?: AbortSignal) {
  return Effect.runPromise(work, { signal });
}

export function background<A, E, R>(ctx: Lifetime, work: Effect.Effect<A, E, R>) {
  return Effect.contextWith<R, void, never, never>(services => Effect.sync(() => {
    ctx.waitUntil(Effect.runPromiseWith(services)(Effect.ignoreCause(work)));
  }));
}

export function publicMessage(error: unknown, fallback: string) {
  return error instanceof OpError ? error.message : fallback;
}
