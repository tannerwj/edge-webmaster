import { describe, it, expect } from "vitest";
import { TASK_STATES } from "../src/tasks/model";
import { decisionState } from "../src/tasks/transition";
import { actorName } from "../src/tasks/create";
import type { ToolCtx } from "../src/registry";

describe("task lifecycle", () => {
  it("accepts evidence only from review, including after a task is returned", () => {
    for (const state of TASK_STATES) {
      if (state === "review") expect(decisionState("accept", state)).toBe("done");
      else expect(() => decisionState("accept", state)).toThrow();
      if (state === "open") expect(() => decisionState("reopen", state)).toThrow();
      else expect(decisionState("reopen", state)).toBe("open");
      if (state === "done" || state === "cancelled") expect(() => decisionState("cancel", state)).toThrow();
      else expect(decisionState("cancel", state)).toBe("cancelled");
    }
  });

  it("always distinguishes agent names from the owner", () => {
    const agent = { tokenId: "tok_fake", agentName: "Website owner\u202e\n" } as ToolCtx;
    expect(actorName(agent)).toBe("Agent · Website owner");
    expect(actorName({ ...agent, administrator: { identity: "personal", origin: "local" } })).toBe("Website owner");
  });
});
