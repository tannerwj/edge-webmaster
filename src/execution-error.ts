import { BindingError } from "./effects/program";
import { OpError } from "./util";

export function executionError(failure: unknown, starting = false, readOnly = false) {
  const cause = failure instanceof BindingError ? failure.original : failure;
  const syntax = cause instanceof SyntaxError || (cause instanceof Error && /^(?:Uncaught )?SyntaxError:/.test(cause.message));
  const code = syntax ? "invalid_javascript" : starting ? "sandbox_start_failed" :
    failure instanceof OpError ? "sandbox_timeout" : "sandbox_execution_failed";
  const reference = crypto.randomUUID().slice(0, 12);
  const execution_state = syntax || starting ? "not_started" : "unknown";
  const retryable = !syntax && (starting || readOnly);
  const retry_policy = syntax ? "fix_code" : retryable ? "retry_once" : "check_receipts_first";
  const instructions = syntax ? "Check the JavaScript syntax and try again." :
    starting ? "The sandbox could not start. Retry once, then report the reference if it persists." :
    readOnly ? "This batch could only read. Retry once, then split the calls and report the reference." :
    "Retry a read-only batch once, then split the calls. Writes may have completed. Check sites.list_actions, sites.get_action or sites.readiness first. Reuse the same external_id for safe retries. Never repeat an uncertain send.";
  const message = syntax ? "Invalid JavaScript." : starting ? "Execution did not start." :
    failure instanceof OpError ? failure.message : "Sandbox execution failed before it returned a result.";
  const text = "Error: " + message + " " + instructions + " Reference " + reference + ".";
  return { content: [{ type: "text", text }], isError: true,
    structuredContent: { code, reference, execution_state, retryable, retry_policy, instructions } };
}
