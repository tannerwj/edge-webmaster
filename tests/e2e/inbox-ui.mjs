import assert from "node:assert/strict";

export async function inboxUI(page,inspect) {
  const link=name=>page.getByRole("link",{name,exact:true});
  const heading=name=>page.getByRole("heading",{name,exact:true});
  const lane=name=>page.getByRole("group",{name:"Work queue"}).getByRole("button",{name});
  await page.goto(process.env.BASE+"/sites");
  await link("Priority inbox").click();
  await heading("Priority inbox").waitFor();
  await page.locator(".inbox-item").first().waitFor();
  await inspect("inbox-all");
  await page.getByRole("combobox",{name:"Website",exact:true}).selectOption("https://inbox.example.com/");
  await link("Check a partner fact").waitFor();
  await lane(/Owner decisions/).click();
  await link("Check a partner fact").waitFor();
  assert.equal(await link("Review the plans page").count(),0);
  await page.setViewportSize({width:390,height:844});
  await page.getByText("Next read",{exact:true}).click();
  const snippet=await page.locator(".inbox-item pre").innerText();
  assert.match(snippet,/^return sites.get_task\(/);
  assert.doesNotMatch(snippet,/partner|session-id|secret/);
  await inspect("inbox-owner");
  await link("Check a partner fact").click();
  await heading("Check a partner fact").waitFor();
  await page.getByRole("navigation",{name:"Site workspace"}).getByRole("link",{name:"Overview",exact:true}).click();
  await link("Site inbox →").click();
  await link("Review the plans page").waitFor();
  await lane(/Agent work/).click();
  await page.getByRole("combobox",{name:"Work type",exact:true}).selectOption("alert");
  await page.locator(".inbox-item").filter({hasText:"Google Search"}).first().waitFor();
  assert.match(await page.locator(".inbox-item").first().innerText(),/Google Search/);
  await inspect("inbox-alert");
  await link("Open →").first().click();
  await heading("Selected opportunity").waitFor();
  await link("All opportunities →").click();
  await page.getByText(/active opportunities/).first().waitFor();
  await page.setViewportSize({width:1440,height:960});
  console.log("PASS desktop and mobile priority inbox, site filters, evidence-only snippets, owner decisions, task and finding links");
}
