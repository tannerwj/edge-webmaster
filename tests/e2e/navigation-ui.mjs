import assert from "node:assert/strict";

export async function navigationUI(page,inspect) {
  const link = name => page.getByRole("link",{name,exact:true});
  const button = name => page.getByRole("button",{name,exact:true});
  const title = name => page.getByRole("heading",{name,exact:true});
  await page.goto(process.env.BASE+"/sites/links.example.com/pages");
  await link("Explore internal navigation →").click();
  await title("Routes from /").waitFor();
  await page.getByLabel("Route filter").selectOption("required");
  await button("Trace /catalog/").click();
  await title("Route to /catalog/").waitFor();
  await button("Test retiring this page").click();
  await title("Simulated impact").waitFor();
  assert.equal(await page.getByText("Lost route",{exact:true}).count(),2);
  await inspect("map-phone");
  await page.setViewportSize({width:1440,height:960});
  await page.getByLabel("From path").fill("/blog/");
  await page.getByLabel("To path").fill("/catalog/order");
  await button("Add to preview").click();
  await page.getByText("Lost 1",{exact:true}).waitFor();
  assert.equal(await page.getByText("Lost route",{exact:true}).count(),1);
  await title("Simulated impact").evaluate(e=>e.scrollIntoView({block:"center"}));
  await inspect("map-impact");
  await button("Clear preview").click();
  await title("Simulated impact").waitFor({state:"detached"});
  await page.getByLabel("Entry directory").fill("/catalog/");
  await button("Map directory").click();
  await title("Routes from /catalog/").waitFor();
  await page.getByLabel("Route filter").selectOption("all");
  await button("Trace /catalog/pricing").click();
  await title("Route to /catalog/pricing").waitFor();
  await link("Page evidence →").click();
  await link("Trace recorded routes →").click();
  await title("Route to /catalog/pricing").waitFor();
  await title("Routes from /").waitFor();
  await inspect("map-evidence");
  console.log("PASS Chrome link map, mobile retirement, alternate routes, undo, directory and page evidence");
}
