import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const site = "https://build.example.com/";
function output() {
  const dir=mkdtempSync(join(tmpdir(),"public-fixture-"));
  try {
    writeFileSync(join(dir,"index.html"),'<title>Bench 2</title><main>Try our plans</main><a href="plans">Plans</a>');
    writeFileSync(join(dir,"plans.html"),'<title>Plans for five</title><main>The price table</main><a href="docs">Docs</a>');
    writeFileSync(join(dir,"press.html"),'<title>Newsroom</title><main>Contact us</main>');
    const script=fileURLToPath(new URL("../../scripts/inspect-build.mjs",import.meta.url));
    return execFileSync(process.execPath,[script,"--dir",dir,"--paths","clean","--site",site,"--include-links",
      "--output","inventory","--label","Browser build"]);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

export async function inventoryUI(page,inspect) {
  const link = name=>page.getByRole("link",{name,exact:true});
  const button = name=>page.getByRole("button",{name,exact:true});
  const heading = name=>page.getByRole("heading",{name,exact:true});
  await page.goto(process.env.BASE+"/sites/build.example.com/pages");
  await link("Refresh from a build →").click();
  await heading("Refresh from a build").waitFor();
  const input=page.getByLabel("Build observations");
  await input.fill('{"site_url":"https://example.org/"}');
  await button("Preview inventory update").click();
  await page.getByText("Use the exact site_url for this website.").waitFor();
  await page.getByLabel("Choose inventory JSON").setInputFiles({name:"build.json",mimeType:"application/json",buffer:output()});
  await page.waitForFunction(()=>document.querySelector("textarea")?.value.includes("Browser build"));
  await button("Preview inventory update").click();
  await page.getByText(/New pages are excluded/).waitFor();
  await page.getByText("Removed · /test",{exact:true}).waitFor();
  await page.getByLabel("Include new pages with an indexing goal").check();
  assert.equal(await button("Apply inventory update").count(),0);
  await button("Preview inventory update").click();
  await page.getByText("Plans for five",{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:844});
  await page.locator("#inventory-review").evaluate(el=>el.scrollIntoView({block:"start"}));
  await inspect("build-phone");
  await page.getByLabel("Inventory change filter").selectOption("add");
  await heading("1 matching observation").waitFor();
  await page.getByText("Newsroom",{exact:true}).waitFor();
  await page.getByLabel("Inventory change filter").selectOption("");
  await heading("3 matching observations").waitFor();
  await page.getByLabel(/I reviewed all 3 page changes/).check();
  // Let the loading state paint before either request fills the mobile viewport.
  const pending=Promise.withResolvers();
  await page.route("**/api/workspace/{get_inventory_update,inventory_history}",async route=>{
    await pending.promise;
    await route.continue();
  },{times:2});
  await button("Apply inventory update").click();
  const receipt=heading("Saved inventory update");
  try {
    await receipt.waitFor();
    await receipt.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  } finally { pending.resolve(); }
  await page.getByText(/Updated · Revision 2 → 3/).first().waitFor();
  await receipt.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  const box=await receipt.boundingBox();
  assert.ok(box && box.y>65 && box.y<400,"Saved comparison should be visible after a refresh");
  await inspect("build-receipt");
  await page.setViewportSize({width:1440,height:960});
  await button("Preview inventory update").click();
  await page.getByText(/Unchanged · Revision 3/).first().waitFor();
  assert.equal(await button("Apply inventory update").count(),0);
  await button("View changes").first().click();
  await heading("Saved inventory update").waitFor();
  await link("/plans").click();
  await page.getByText("Versioned price table for a team of five",{exact:true}).first().waitFor();
  await inspect("build-verified");
  console.log("PASS offline build to Chrome inventory, new-page opt-in, narrow preview, link removals, saved receipt, retry and retained evidence");
}
