import * as Effect from "effect/Effect";
import { BodyTooLarge, parseJson, readText } from "./effects/http";
import { fail, operation } from "./effects/program";
import { isRecord, OpError } from "./util";

export const readJson = operation(function* (req: Request, limit: number = 256 * 1024) {
  if (!req.body) return yield* fail("Provide a request body.");
  const error = "Use a valid JSON request.";
  const text = yield* Effect.mapError(readText(req, limit), e => e instanceof BodyTooLarge ? e : new OpError(error));
  return yield* parseJson(text, error);
});

export const readObject = operation(function* (req: Request, limit?: number) {
  const body = yield* readJson(req, limit);
  if (!isRecord(body)) return yield* fail("Expected a JSON object.");
  return body;
});
