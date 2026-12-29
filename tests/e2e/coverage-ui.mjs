import assert from "node:assert/strict";

export async function coverageUI(page, inspect) {
  const link = name => page.getByRole("link", { name, exact: true });
  const button = name => page.getByRole("button", { name, exact: true });
  const title = name => page.getByRole("heading",{ name,exact: true });
  const view = async key => {
    await page.evaluate(() => window.scrollTo(0,0));
    await inspect(key);
  };
  await page.setViewportSize({ width: 1440, height: 960 });
  await link("AI visibility").click();
  await link("Answer map").click();
  await title("Buyer questions").waitFor();
  await page.getByLabel("Filter by question or topic").fill("Small studio owners");
  const match = page.locator(".finding h3 a").first();
  await match.waitFor();
  const question = await match.innerText();
  await view("answer-map");
  await match.click();
  await link("Read an example").waitFor();
  await page.getByText("best studio calendar",{ exact:true }).waitFor();
  await page.getByText("What is the cost for five studios?",{ exact:true }).waitFor();
  await page.locator(".lab-item").filter({ hasText: "Studio plans" }).getByRole("button",{ name:"Review match" }).click();
  const select = page.getByRole("combobox",{ name:"Firsthand evidence" });
  await select.selectOption({ label:"Example invoice for five studios" });
  await page.getByLabel("Why this page fits").fill("Worked example and line items checked on the public plan page.");
  await page.setViewportSize({ width: 320, height: 760 });
  await button("Save page choice").scrollIntoViewIfNeeded();
  await inspect("answer-proof-phone");
  await button("Save page choice").click();
  await page.locator("blockquote").filter({ hasText:"Example invoice" }).waitFor();
  await view("answer-brief-phone");
  const checkBrief = async () => {
    const heading = await title(question).boundingBox();
    assert.ok(heading.y > 65 && heading.y < 410, "Question heading starts at " + heading.y);
    const back = await link("← Answer map").boundingBox();
    const range = await page.getByLabel("Answer window").boundingBox();
    assert.ok(back.x + back.width <= range.x && Math.abs(back.y - range.y) < 24, "Keep the answer window beside the back link");
  };
  await checkBrief();
  const widerText = await page.addStyleTag({ content: ".lab { letter-spacing: 0.1em } .lab select { letter-spacing: 0.06em }" });
  try { await checkBrief(); } finally { await widerText.evaluate(node => node.remove()); }
  for (const nav of ["Site workspace","AI visibility"]) {
    const node = page.getByRole("navigation",{ name:nav,exact:true });
    const rect = await node.locator("[aria-current]").boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 320);
  }
  await page.getByLabel("Jump to section · AI visibility").selectOption("questions");
  await title("Track buyer questions").waitFor();
  await page.getByLabel("Jump to section · AI visibility").selectOption("coverage");
  await link(question).click();
  await link("Draft investigation").waitFor();
  await page.setViewportSize({ width:1440, height:960 });
  await view("answer-brief");
  await link("https://studio.example.com/pricing").click();
  await title("Buyer questions assigned to this page").waitFor();
  await link(question).click();
  await link("Draft investigation").click();
  assert.equal(await page.getByLabel(/Public page URL/).inputValue(),"https://studio.example.com/pricing");
  const request = await page.getByLabel("Requested work").inputValue();
  assert.match(request,/sites\.question_brief/);
  assert.ok(!request.includes("Harbor Calendar") && !request.includes("1234"));
  await button("Create task").click();
  await button("Copy handoff for agent").waitFor();
  await link("Overview").click();
  await title("Latest reports").waitFor();
  console.log("PASS Chrome answer map, observed searches, phone proof selection, URL linkage and safe task drafts");
}
