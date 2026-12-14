import assert from "node:assert/strict";

export async function clarityUI(page, inspect) {
  const link = name => page.getByRole("link", { name, exact: true });
  await page.setViewportSize({ width: 1440, height: 960 });
  await link("Connections").click();
  await page.locator("section").filter({ has: page.getByRole("heading", { name: "Microsoft Clarity" }) }).getByRole("link", { name: "Open" }).click();
  const website = page.getByRole("combobox", { name: "Clarity website" });
  await website.selectOption("https://studio.example.com/");
  await page.getByLabel("Clarity project ID").fill("northwind");
  const field = page.getByLabel("Data export token");
  await field.fill("clarity-fixture-studio");
  await page.getByRole("button", { name: "Connect project" }).click();
  await page.getByText(/Project saved/).waitFor();
  assert.equal(await field.inputValue(), "");
  await page.evaluate(() => window.scrollTo(0, 0));
  await inspect("clarity");
  await link("Open visitor friction").click();
  await page.getByRole("button", { name: "Refresh selected (1)", exact: true }).click();
  await page.getByRole("heading", { name: "Sessions affected" }).waitFor();
  const row = page.locator(".friction-list li").filter({ hasText: "/pricing" });
  await row.getByText("6.5%", { exact: true }).waitFor();
  await page.getByLabel("Friction indicator").selectOption("script_error");
  await row.getByText("5%", { exact: true }).waitFor();
  await page.getByLabel("Friction indicator").selectOption("dead_click");
  await row.scrollIntoViewIfNeeded();
  await inspect("friction");
  await page.setViewportSize({ width: 320, height: 760 });
  await row.scrollIntoViewIfNeeded();
  await inspect("friction-phone");
  await row.getByRole("link").click();
  await page.getByText("Check unresponsive controls", { exact: true }).first().waitFor();
  await link("Overview").click();
  await page.getByRole("heading", { name: "Latest reports" }).waitFor();
  console.log("PASS Chrome Clarity onboarding, empty secret field, scoped export, per-page rates and mobile navigation");
}
