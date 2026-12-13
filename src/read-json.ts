import { OpError } from "./util";

export async function readJson(req: Request | Response, limit = 256 * 1024): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new OpError("Provide a request body.");
  const decoder = new TextDecoder();
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new OpError("Request too large. Send a smaller batch.");
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof OpError) throw error;
    throw new OpError("Use a valid JSON request.");
  } finally { await reader.cancel().catch(() => undefined); }
}
