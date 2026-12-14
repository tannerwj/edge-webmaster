import assert from "node:assert/strict";

async function assets(page) {
  return page.evaluate(() => performance.getEntriesByType("resource")
    .filter(entry => new URL(entry.name).pathname.startsWith("/assets/"))
    .map(entry => ({ id: new URL(entry.name).pathname.split("/").at(-1).split("-")[0], transfer: entry.transferSize }))
    .sort((a,b) => a.id.localeCompare(b.id)));
}

export async function dashboardAssets(browser) {
  const base = process.env.BASE;
  assert.equal(new URL(base).hostname,"127.0.0.1");
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base);
  const input = page.getByLabel("Setup token");
  await input.waitFor();
  assert.deepEqual(await assets(page),[]);
  const allowed = await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.unlistedTestScript = true";
    document.head.append(script);
    script.remove();
    return window.unlistedTestScript;
  });
  assert.equal(allowed, undefined);
  await input.fill("bad-local-value");
  await input.press("Enter");
  await page.getByRole("alert").waitFor();
  assert.equal(await input.inputValue(),"");
  assert.deepEqual(await assets(page),[]);
  await input.fill(process.env.SETUP_TOKEN);
  await input.press("Enter");
  const title = page.getByRole("heading",{ name: "Workspace overview" });
  await title.waitFor();
  assert.deepEqual((await assets(page)).map(a => a.id), ["dashboard","runtime"]);
  await page.reload();
  await title.waitFor();
  assert.deepEqual(await assets(page), [{ id: "dashboard", transfer: 0 },{ id: "runtime", transfer: 0 }]);
  const changed = "**/assets/dashboard-*.js";
  await page.route(changed, async route => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: body + "\nwindow.changedBundle = true;" });
  });
  await page.reload();
  await page.getByText(/Couldn’t load this version/).waitFor();
  assert.equal(await title.count(),0);
  assert.equal(await page.evaluate(() => window.changedBundle),undefined);
  await page.unroute(changed);
  await page.getByRole("button",{ name: "Reload page" }).click();
  await title.waitFor();
  await page.close();
  console.log("PASS Chrome sign-in isolation, Enter submission, invalid token recovery, cached scripts, modified asset rejection and reload");
}

export async function panelFailure(page) {
  const missing = "**/assets/visibility-*.js";
  await page.route(missing,route => route.fulfill({ status: 404,body: "Gone" }));
  await page.goto(process.env.BASE + "/sites/studio.example.com/visibility");
  await page.getByText("Couldn’t load this section").waitFor();
  await page.unroute(missing);
  await page.getByRole("button",{ name: "Reload page" }).click();
  await page.getByRole("navigation",{ name: "AI visibility" }).waitFor();
  assert.deepEqual((await assets(page)).map(a => a.id),["dashboard","runtime","visibility"]);
  console.log("PASS Chrome lost release recovery, direct section navigation and on-demand loading");
}
