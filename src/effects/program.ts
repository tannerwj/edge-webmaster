import type * as Exit from "effect/Exit";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import { OpError } from "../util";

type Binding = "database" | "crypto" | "platform" | "network" | "body";

// A rejection can contain SQL, credentials or provider text. Keep the
// original available to the local adapter only, never in a serialized cause.
export class BindingError extends Data.TaggedError("BindingError")<{ readonly source: Binding }> {
  readonly #original: unknown;

  constructor(source: Binding, original: unknown) {
    super({ source });
    this.#original = original;
  }

  get original(): unknown { return this.#original; }
  override get message() { return this.source + " operation failed"; }
}

export type Failure = BindingError | OpError;
export type Program<A> = Effect.Effect<A, Failure>;
export type Steps<A> = Effect.fn.Return<A, Failure>;

// Shared validators also run in the browser. Translate only their documented
// exception into an expected failure. Programming errors remain defects.
function checked<A, E, R>(work: Effect.Effect<A, E, R>) {
  return Effect.catchDefect(work, error => error instanceof OpError ? Effect.fail(error) : Effect.die(error));
}

export function operation<Args extends unknown[], A>(body: (...args: Args) => Steps<A>): (...args: Args) => Program<A> {
  const build = Effect.fnUntraced(body);
  return (...args) => checked(build(...args));
}

export function program<A>(body: () => Steps<A>): Program<A> {
  return checked(Effect.gen(body));
}

export function validate<A>(run: () => A) {
  return checked(Effect.sync(run));
}

export function fail(message: string) {
  return Effect.fail(new OpError(message));
}

// Once D1 reserves the attempt, even an interrupted provider call needs a
// receipt. Only the send is interruptible. A missing claim never sends.
export function withReceipt<C, A, B>(
  reserve: Program<C | null>,
  send: (claim: C) => Program<A>,
  record: (claim: C, outcome: Exit.Exit<A, Failure>) => Program<B>,
): Program<B | null> {
  return Effect.uninterruptibleMask(restore => program(function* () {
    const claim = yield* reserve;
    if (claim === null) return null;
    const outcome = yield* Effect.exit(restore(Effect.suspend(() => send(claim))));
    return yield* record(claim, outcome);
  }));
}

function binding(source: Binding) {
  return <A>(run: () => A | PromiseLike<A>) => Effect.tryPromise({
    try: () => Promise.resolve(run()),
    catch: error => error instanceof OpError ? error : new BindingError(source, error),
  });
}

export const database = binding("database");
export const cryptoIO = binding("crypto");
export const platform = binding("platform");
export const bodyIO = binding("body");

export const sha256Hex = Effect.fnUntraced(function* (text: string) {
  const digest = yield* cryptoIO(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
});
