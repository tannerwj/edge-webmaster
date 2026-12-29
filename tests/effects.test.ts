import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it, vi } from "vitest";
import { sealSecret } from "../src/creds";
import { BodyTooLarge, HttpClient, HttpStatusError, readText, request } from "../src/effects/http";
import { BindingError, database, withReceipt } from "../src/effects/program";
import { background, runRequest } from "../src/effects/worker";
import { googleFetch, googleReport } from "../src/google";
import type { Env } from "../src/registry";
import { OpError } from "../src/util";
import { askEngine, EngineFailure } from "../src/visibility/engines";

const endpoint = "https://reports.example.org/";
const env = { DEPLOYMENT_SECRET: "fixture" } as Env;
const report = () => googleReport(env, endpoint, {}, "test-token");
const never = () => new Promise<never>(() => {});

function simulated<A, E>(work: Effect.Effect<A, E>, client: typeof fetch) {
  return Effect.runPromise(work.pipe(Effect.provideService(HttpClient, client), Effect.provide(TestClock.layer())));
}

function failure(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) throw new Error("Expected a failed operation.");
  return Cause.squash(exit.cause);
}

describe("Worker effects", () => {
  it("defers SQL, retains expected validation failures and hides native diagnostics", async () => {
    const prepare = vi.fn(() => { throw new Error("private SQL"); });
    const work = database(prepare);
    expect(prepare).not.toHaveBeenCalled();
    const error = failure(await Effect.runPromiseExit(work));
    expect(error).toBeInstanceOf(BindingError);
    expect(String(error) + JSON.stringify(error)).not.toContain("private SQL");
    expect(prepare).toHaveBeenCalledOnce();
    const invalid = database(() => { throw new OpError("Choose a site."); });
    expect(failure(await Effect.runPromiseExit(invalid))).toBeInstanceOf(OpError);
  });

  it("registers detached work once, inherits services and contains audit failures", async () => {
    const waitUntil = vi.fn<(promise: Promise<unknown>) => void>();
    const client = vi.fn(async () => new Response("done"));
    const work = background({ waitUntil }, request(endpoint, {}, res => readText(res, 5)).pipe(
      Effect.andThen(database(() => Promise.reject(new Error("private SQL")))),
    ));
    expect(waitUntil).not.toHaveBeenCalled();
    await runRequest(Effect.provideService(work, HttpClient, client));
    expect(waitUntil).toHaveBeenCalledOnce();
    await expect(waitUntil.mock.calls[0]![0]).resolves.toBeUndefined();
    expect(client).toHaveBeenCalledOnce();
  });

  it("bounds real stream bytes and preserves split UTF-8 characters", async () => {
    function make() {
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([0xe2]));
          controller.enqueue(new Uint8Array([0x82, 0xac]));
          controller.close();
        },
      }), { headers: { "content-length": "1" } });
    }
    expect(await Effect.runPromise(readText(make(), 3))).toBe("€");
    await expect(Effect.runPromise(readText(make(), 2))).rejects.toBeInstanceOf(BodyTooLarge);
    await expect(Effect.runPromise(readText(new Response(new Uint8Array([0xff])), 3))).rejects.toBeInstanceOf(BindingError);
  });

  it.each(["headers", "body"])("interrupts stalled %s without waiting for remote cancellation", async phase => {
    const cancel = vi.fn(never);
    const body = new ReadableStream({ cancel }, { highWaterMark: 0 });
    const abort = vi.fn();
    const client = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (phase === "body") return new Response(body);
      init?.signal?.addEventListener("abort", abort);
      return never();
    });
    await simulated(Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(request(endpoint, {}, res => readText(res, 100), 1000));
      yield* TestClock.adjust(999);
      expect(client).toHaveBeenCalledOnce();
      expect(abort).not.toHaveBeenCalled();
      expect(cancel).not.toHaveBeenCalled();
      yield* TestClock.adjust(1);
      expect(failure(yield* Fiber.await(fiber))).toMatchObject({ message: expect.stringMatching(/timed out/) });
    }), client);
    expect(abort).toHaveBeenCalledTimes(phase === "headers" ? 1 : 0);
    expect(cancel).toHaveBeenCalledTimes(phase === "body" ? 1 : 0);
    expect(body.locked).toBe(false);
  });

  it("discards a late response after client disconnect", async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const headers = Promise.withResolvers<Response>();
    const cancelled = Promise.withResolvers<void>();
    const client: typeof fetch = (_, init) => {
      started.resolve(init!.signal!);
      return headers.promise;
    };
    const stop = new AbortController();
    const work = request(endpoint, {}, res => readText(res, 100));
    const done = runRequest(Effect.provideService(work, HttpClient, client), stop.signal);
    const signal = await started.promise;
    stop.abort();
    await expect(done).rejects.toBeDefined();
    expect(signal.aborted).toBe(true);
    headers.resolve(new Response(new ReadableStream({ cancel() { cancelled.resolve(); } })));
    await cancelled.promise;
  });

  it("accepts empty success on a sitemap write and rejects it for a report", async () => {
    const client = async () => new Response("");
    const write = googleFetch(env, endpoint, { method: "PUT" }, "test-token");
    await expect(simulated(write, client)).resolves.toEqual({});
    await expect(simulated(report(), client)).rejects.toThrow(/invalid/);
  });

  it("retries a transient report once, releasing the rejected body first", async () => {
    const cancel = vi.fn();
    const client = vi.fn(async () => client.mock.calls.length === 1
      ? new Response(new ReadableStream({ cancel }), { status: 503 }) : Response.json({ rows: [] }));
    await simulated(Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(report());
      yield* TestClock.adjust(249);
      expect(cancel).toHaveBeenCalledOnce();
      expect(client).toHaveBeenCalledOnce();
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toEqual({ rows: [] });
    }), client);
    expect(client).toHaveBeenCalledTimes(2);
  });

  it.each([[429, false, 1], [503, true, 1], [502, false, 2], [504, false, 2], [400, false, 1]] as const)(
    "caps attempts for %i with Retry-After %s", async (status, retryAfter, attempts) => {
      const client = vi.fn(async () => new Response("private detail", { status, headers: retryAfter ? { "retry-after": "2" } : {} }));
      await simulated(Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(report());
        yield* TestClock.adjust(2000);
        const error = failure(yield* Fiber.await(fiber));
        expect(error).toBeInstanceOf(HttpStatusError);
        expect(error).toMatchObject({ status });
        expect(String(error)).not.toContain("private detail");
      }), client);
      expect(client).toHaveBeenCalledTimes(attempts);
    },
  );

  it("records an interrupted delivery once and skips a duplicate reservation", async () => {
    const started = Promise.withResolvers<void>();
    const cancelled = vi.fn();
    const client: typeof fetch = (_, init) => {
      init!.signal!.addEventListener("abort", cancelled);
      started.resolve();
      return never();
    };
    const send = vi.fn(() => googleFetch(env, endpoint, { method: "PUT" }, "test-token"));
    const receipts: string[] = [];
    const record = vi.fn((id: string, outcome: Exit.Exit<unknown, unknown>) =>
      database(() => receipts.push(id + (Exit.isSuccess(outcome) ? " delivered" : " uncertain"))));
    const submit = (claim: string | null) => withReceipt(database(() => claim), send, record);
    expect(await Effect.runPromise(submit(null))).toBeNull();
    expect(send).not.toHaveBeenCalled();
    const controller = new AbortController();
    const result = runRequest(Effect.provideService(submit("claim"), HttpClient, client), controller.signal);
    await started.promise;
    controller.abort();
    await expect(result).rejects.toBeDefined();
    expect(cancelled).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledOnce();
    expect(receipts).toEqual(["claim uncertain"]);
    const [claim, outcome] = record.mock.calls[0]!;
    expect(claim).toBe("claim");
    expect(Exit.isFailure(outcome)).toBe(true);
  });

  it("never repeats a provider write or paid answer on 503", async () => {
    const secret = await Effect.runPromise(sealSecret(env, "test-key"));
    const client = vi.fn(async () => new Response("private detail", { status: 503 }));
    const write = googleFetch(env, endpoint, { method: "PUT" }, "test-token");
    const paid = askEngine(env, "OpenAI", "fixture", secret, { question: "Test?", market: "", language: "" });
    await expect(Effect.runPromise(Effect.provideService(write, HttpClient, client))).rejects.toBeInstanceOf(HttpStatusError);
    expect(client).toHaveBeenCalledOnce();
    await expect(Effect.runPromise(Effect.provideService(paid, HttpClient, client))).rejects.toBeInstanceOf(EngineFailure);
    expect(client).toHaveBeenCalledTimes(2);
  });
});
