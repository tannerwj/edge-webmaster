import assert from "node:assert/strict";

export async function actionsUI(page, inspect) {
  await page.getByRole("link", { name: /Prepare submission/ }).click();
  await page.getByLabel("Submission type").selectOption("gsc_submit_sitemap");
  assert.equal(await page.getByLabel("Exact sitemap URL").inputValue(), "https://studio.example.com/sitemap.xml");
  await page.getByLabel("Why submit this now?").fill("Calendar comparison added to the published sitemap.");
  await page.getByRole("button", { name: "Queue for review" }).click();
  await page.getByRole("heading", { name: "Owner review" }).waitFor();
  await page.getByRole("link", { name: "View linked change" }).click();
  await page.getByText("Added calendar sync comparison", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Submissions", exact: true }).click();
  await page.getByLabel("Submission status").selectOption("pending");
  await page.getByRole("link", { name: /Send sitemap to Google/ }).click();
  await page.getByRole("button", { name: "Review and send" }).click();
  const confirm = page.getByLabel("Type studio.example.com to confirm");
  const send = page.getByRole("button", { name: "Approve and send once" });
  await confirm.fill("example.com");
  assert.ok(await send.isDisabled());
  await confirm.fill("studio.example.com");
  assert.ok(await send.isEnabled());
  await inspect("review-submission");
  await page.setViewportSize({ width: 320, height: 760 });
  await inspect("review-submission-phone");
  await send.click();
  await page.getByText("Provider accepted the submission.", { exact: false }).waitFor();
  await page.reload();
  await page.getByText("succeeded", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Review and send" }).count(), 0);
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  console.log("PASS Chrome linked change, submission queue, hostname confirmation, phone approval and persistent receipt");
}
