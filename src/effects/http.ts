import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { BindingError, bodyIO, fail, operation, type Program, type Steps } from "./program";
import { OpError } from "../util";

export const HttpClient = Context.Reference<typeof fetch>("webmaster/HttpClient", {
  defaultValue: () => (input, init) => fetch(input, init),
});

// The consumer closes immediately. An upstream cancellation promise can
// hang or reject, so never wait for it in an uninterruptible finalizer.
function cancel(stream: Pick<ReadableStream, "cancel">) {
  try { void stream.cancel().catch(() => {}); } catch { /* already closed */ }
}

const acquire = Effect.fnUntraced(function* (url: string, init: RequestInit) {
  const client = yield* HttpClient;
  return yield* Effect.tryPromise({
    try: interrupt => {
      const signal = init.signal ? AbortSignal.any([init.signal, interrupt]) : interrupt;
      if (signal.aborted) throw signal.reason;
      return client(url, { redirect: "manual", ...init, signal }).then(response => {
        if (!signal.aborted) return response;
        // The client delivered late headers after the owner was interrupted.
        if (response.body && !response.bodyUsed) cancel(response.body);
        throw signal.reason;
      });
    },
    catch: error => new BindingError("network", error),
  });
});

export function deadline<A>(work: Program<A>, ms: number): Program<A> {
  return Effect.timeoutOrElse(work, {
    duration: ms,
    orElse: () => fail("The provider timed out. Check the result before retrying."),
  });
}

// Keep the deadline active until the body is consumed. Also release unused
// bodies on status-only checks, redirects and rejected responses.
export function request<A>(url: string, init: RequestInit, use: (response: Response) => Program<A>, ms = 15_000) {
  return deadline(Effect.acquireUseRelease(
    Effect.interruptible(acquire(url, init)),
    use,
    res => Effect.sync(() => { if (res.body && !res.bodyUsed) cancel(res.body); }),
  ), ms);
}

export class HttpStatusError extends OpError {
  constructor(message: string, readonly status: number, readonly retryAfter = false) { super(message); }
}

export class BodyTooLarge extends OpError {
  constructor() { super("Request too large. Send a smaller batch."); }
}

export const readText = operation(function* (source: Request | Response, limit: number): Steps<string> {
  const stream = source.body;
  if (!stream) return "";
  // Cancelling an untouched inbound request in workerd can reset the
  // connection before the client receives the 413 response.
  if (source instanceof Response && Number(source.headers.get("content-length")) > limit) {
    cancel(stream);
    return yield* Effect.fail(new BodyTooLarge());
  }
  return yield* Effect.acquireUseRelease(
    bodyIO(() => stream.getReader()),
    reader => Effect.gen(function* () {
      const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
      const chunks: string[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = yield* bodyIO(() => reader.read());
        if (done) break;
        size += value.byteLength;
        if (size > limit) return yield* Effect.fail(new BodyTooLarge());
        chunks.push(yield* Effect.try({
          try: () => decoder.decode(value, { stream: true }),
          catch: e => new BindingError("body", e),
        }));
      }
      chunks.push(yield* Effect.try({ try: () => decoder.decode(), catch: e => new BindingError("body", e) }));
      return chunks.join("");
    }),
    (reader, exit) => Effect.sync(() => {
      if (Exit.isFailure(exit)) cancel(reader);
      reader.releaseLock();
    }),
  );
});

export function parseJson(text: string, message: string) {
  return Effect.try({ try: (): unknown => JSON.parse(text), catch: () => new OpError(message) });
}

export function providerJson(res: Response, name: string, limit = 8 * 1024 * 1024, allowEmpty = false) {
  const error = name + " returned an invalid or oversized response.";
  return readText(res, limit).pipe(
    Effect.mapError(() => new OpError(error)),
    Effect.flatMap(text => allowEmpty && !text.trim() ? Effect.succeed({}) : parseJson(text, error)),
  );
}
