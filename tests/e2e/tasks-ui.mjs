import assert from "node:assert/strict";
import { token, workspace } from "./site-client.mjs";

export async function tasksUI(page, inspect) {
  const site_url = "https://studio.example.com/";
  const link = name => page.getByRole("link", { name, exact: true });
  const button = name => page.getByRole("button", { name, exact: true });
  const view = async key => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await inspect(key);
  };
  await page.setViewportSize({ width: 1440, height: 960 });
  await link("Opportunities").click();
  await page.getByLabel("Search findings").fill("unresponsive");
  const finding = page.locator(".finding").filter({ hasText: "/pricing" });
  await finding.getByRole("link", { name: "Create task" }).click();
  assert.equal(await page.getByLabel("Task title").inputValue(), "Check unresponsive controls");
  await page.getByLabel("Acceptance criteria").fill("Give a reproducible viewport, interaction and expected behavior.");
  await view("task-create");
  await button("Create task").click();
  await button("Copy handoff for agent").waitFor();
  const id = page.url().split("/").at(-1);
  const { revision } = await workspace("get_context", { site_url });
  const writer = await token("write", null, { mode: "site", site_url, revision, providers: ["clarity"] });
  const args = { site_url, id, session_id: "browser-session" };
  const lease = await writer.execute("return sites.claim_task(" + JSON.stringify({ ...args, revision: 1 }) + ");");
  assert.equal(lease.state, "claimed");
  await button("Refresh task").click();
  await page.getByText(/holds this claim until/).waitFor();
  const handoff = { ...args, revision: lease.revision, action: "submit", note: "Reproduced with touch input.",
    evidence: "At 320px, tapping the yearly label did not change the price. The adjacent toggle worked." };
  await writer.execute("return sites.update_task(" + JSON.stringify(handoff) + ");");
  await link("Tasks").click();
  await page.getByRole("button", { name: /Review 1/ }).click();
  await page.getByText("Needs review", { exact: true }).waitFor();
  await view("task-list");
  await page.getByRole("link", { name: /Check unresponsive controls/ }).click();
  await page.getByText(handoff.evidence, { exact: true }).waitFor();
  await view("task-review");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByText(handoff.evidence, { exact: true }).scrollIntoViewIfNeeded();
  await inspect("task-review-phone");
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("accept");
  await page.getByLabel("Decision note").fill("Confirmed the reproduction. Track the fix separately.");
  await button("Record decision").click();
  await page.getByText("Done", { exact: true }).waitFor();
  await page.reload();
  await page.getByText("Accepted", { exact: true }).waitFor();
  await link("Overview").click();
  await page.getByRole("heading", { name: "Latest reports" }).waitFor();
  console.log("PASS Chrome finding promotion, sandbox session claim and proof, mobile review and decision history");
}
