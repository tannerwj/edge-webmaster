import { workspace } from "./site-client.mjs";

export async function experimentUI(page, inspect) {
  const site_url = "https://studio.example.com/";
  const url = site_url + "pricing";
  const { change } = await workspace("record_change", {
    site_url, title: "Pricing examples", occurred_at: Date.parse("2026-09-15T13:00:00Z") / 1000, urls: [url],
  });
  const button = name => page.getByRole("button", { name, exact: true });
  const choose = name => page.getByRole("combobox", { name, exact: true });
  const enter = (key, value) => page.getByLabel(key, { exact: true }).fill(value);
  const view = async name => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await inspect(name);
  };
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.getByRole("link", { name: "Experiments", exact: true }).click();
  await enter("Experiment name", "Do examples help buyers find our pricing?");
  await enter("Hypothesis", "Adding specific examples will increase search clicks to the pricing page.");
  await choose("Measurement source").selectOption("visibility");
  await choose("Success metric").selectOption("first_rate");
  await enter("Minimum change · percentage points", "10");
  await choose("Measurement source").selectOption("search");
  await enter("Minimum change · absolute units", "50");
  await enter("Days per period", "7");
  await enter("Test page", url);
  await enter("Comparison page", site_url + "control");
  await view("experiment-plan");
  await button("Save plan").click();
  await choose("Recorded change").selectOption(change.id);
  await button("Link change").click();
  await page.getByText(/Planned after launch/).waitFor();
  await button("Measure result").click();
  await page.getByText("+56", { exact: true }).waitFor();
  await page.getByText("Target met", { exact: true }).waitFor();
  await view("experiment-result");
  await button("Show measurement history").click();
  await page.getByRole("listitem").filter({ hasText: /\+56 · Target met/ }).waitFor();
  await page.setViewportSize({ width: 320, height: 760 });
  await view("experiment-phone");
  await page.getByText("Record a decision", { exact: true }).click();
  await choose("Decision").selectOption("keep");
  await enter("Rationale", "Compare against sales before expanding to more pages.");
  await button("Close experiment").click();
  await page.getByLabel("Experiment name").waitFor();
  await page.getByLabel("Include closed").check();
  await page.getByText(/Compare against sales/).waitFor();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await page.getByRole("heading", { name: "Latest reports" }).waitFor();
  console.log("PASS Chrome experiment setup, measured comparison, history, closed decisions and phone view");
}
