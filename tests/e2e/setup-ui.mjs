import assert from "node:assert/strict";

export async function setupUI(page,inspect) {
  const link=name=>page.getByRole("link",{name,exact:true});
  const button=name=>page.getByRole("button",{name,exact:true});
  const heading=name=>page.getByRole("heading",{name,exact:true});
  const input=page.getByLabel("Website JSON");
  const uploads=[];
  const listen=req=>{if(req.url().includes("_setup")) uploads.push(req.postData());};
  page.on("request",listen);
  await page.goto(process.env.BASE+"/sites");
  await link("Import sites").click();
  await heading("Import sites").waitFor();
  await input.fill('{"sites":[{"name":"Do not send","api_key":"private fixture"}]}');
  await button("Preview import").click();
  await page.getByText(/Omit credentials/).waitFor();
  assert.equal(uploads.length,0);
  const site_url="https://z-maps.example.com/";
  const sites=[{name:"Maps",site_url,profile:{goal:"Reach new hikers",market:"Utah"},
    properties:{ga4:"properties/42"},pages:["/","/zion"],questions:["Which map should I buy?"]},
    {name:"Skip this",site_url:"inbox.example.com"}];
  const payload=JSON.stringify({sites});
  await page.locator('input[type=file]').setInputFiles({name:"draft.json",mimeType:"application/json",buffer:Buffer.from(payload)});
  await page.waitForFunction(s=>document.querySelector("textarea")?.value===s,payload);
  assert.equal(uploads.length,0);
  await button("Preview import").click();
  await heading("1 to add · 1 existing").waitFor();
  await page.getByText("2 pages · 1 question").click();
  await page.getByText("Which map should I buy?",{exact:false}).first().waitFor();
  assert.equal(uploads.length,1);
  assert.equal(JSON.parse(uploads[0]).sites[0].properties.ga4,"42");
  const submit=button("Add 1 website");
  assert.ok(await submit.isDisabled());
  const consent=page.getByRole("checkbox",{name:/I reviewed/});
  await consent.check();
  assert.ok(await submit.isEnabled());
  await inspect("site-import");
  await input.fill(payload+" ");
  assert.equal(await submit.count(),0);
  await page.setViewportSize({width:390,height:844});
  await button("Preview import").click();
  await heading("1 to add · 1 existing").waitFor();
  assert.ok(await submit.isDisabled());
  await consent.check();
  await inspect("site-import-mobile");
  await submit.click();
  await heading("Added 1 website").waitFor();
  assert.equal(uploads.length,3);
  await link(site_url+" →").click();
  await heading("Maps").waitFor();
  await page.getByText("Reach new hikers",{exact:true}).first().waitFor();
  page.off("request",listen);
  await page.setViewportSize({width:1440,height:960});
  console.log("PASS Chrome import validation before transmission, JSON intake, changed draft invalidation, mobile review and saved profile");
}
