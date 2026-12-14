import { chromium } from "playwright-core";
import assert from "node:assert/strict";

const base = process.env.BASE;
assert.equal(new URL(base).hostname, "127.0.0.1", "Only benchmark the disposable test Worker.");
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });

async function sample(state, results) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    if (state === "authenticated") {
      const login = await page.request.post(base + "/api/login", { data: { token: process.env.SETUP_TOKEN } });
      assert.equal(login.status(),200);
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 80, downloadThroughput: 375000, uploadThroughput: 200000,
    });
    await page.addInitScript(() => {
      const observer = new MutationObserver(() => {
        if (document.querySelector("h1")?.offsetHeight) {
          window.headingTime = performance.now();
          observer.disconnect();
        }
      });
      observer.observe(document,{ subtree: true, childList: true, attributes: true });
    });
    for (const kind of state === "authenticated" ? ["cold","warm"] : ["cold"]) {
      await page.goto(base);
      const name = state === "authenticated" ? "Workspace overview" : "Open your workspace";
      await page.getByRole("heading",{ name }).waitFor({ timeout: 10000 });
      const result = await page.evaluate(() => ({
        ms: Math.round(window.headingTime),
        bytes: performance.getEntriesByType("navigation")[0].encodedBodySize +
          performance.getEntriesByType("resource").filter(e => new URL(e.name).pathname.startsWith("/assets/"))
            .reduce((sum,e) => sum + (e.transferSize ? e.encodedBodySize : 0),0),
      }));
      assert.ok(Number.isFinite(result.ms));
      (results[state + " " + kind] ??= []).push(result);
    }
  } finally { await page.close(); }
}

const results = {};
try {
  for (let i = 0; i < 4; i++) {
    await sample("unlock",results);
    await sample("authenticated",results);
  }
  for (const [name,items] of Object.entries(results)) {
    const a = items.map(x => x.ms).sort((a,b) => a-b);
    console.log("Local dashboard", name, "median heading ms", (a[1]+a[2])/2, "HTML + script bytes", items[0].bytes);
  }
} finally { await browser.close(); }
