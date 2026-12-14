import assert from "node:assert/strict";

export async function trafficUI(page,inspect) {
  const link = name => page.getByRole("link",{name,exact:true});
  await link("Reports").click();
  await page.getByRole("checkbox",{name:"HTTP traffic",exact:true}).waitFor();
  const boxes = page.locator(".source-list input:checked");
  while (await boxes.count()) await boxes.first().uncheck();
  await page.getByRole("checkbox",{name:"HTTP traffic",exact:true}).check();
  await page.getByRole("button",{name:"Refresh selected (1)"}).click();
  await page.getByText("Saved 1 of 1 reports").waitFor();
  await page.getByText("Hourly activity · UTC").waitFor();
  const section = page.locator(".card").filter({has:page.getByRole("heading",{name:"Tracked paths"})});
  const path = section.getByRole("link",{name:"/pricing",exact:true});
  await path.waitFor();
  assert.equal(await section.locator(".vital-gap").count(),1);
  await path.scrollIntoViewIfNeeded();
  await inspect("http-traffic");
  await page.setViewportSize({width:320,height:820});
  await page.getByLabel("Hourly metric").selectOption("server_error_rate");
  await path.scrollIntoViewIfNeeded();
  await inspect("http-traffic-phone");
  await path.click();
  await page.getByText("Check live HTTP responses",{exact:true}).first().waitFor();
  await page.getByLabel("Traffic window").selectOption("1");
  await page.getByRole("button",{name:"Check traffic",exact:true}).click();
  await page.getByText("Hourly activity · UTC").waitFor();
  await page.getByText("Cache outcomes",{exact:true}).scrollIntoViewIfNeeded();
  await inspect("http-path-phone");
  await page.setViewportSize({width:1440,height:960});
  await link("Overview").click();
  await page.getByRole("heading",{name:"Latest reports"}).waitFor();
  console.log("PASS Chrome HTTP dashboard, phone timeline, missing hours and on-demand page check");
}
