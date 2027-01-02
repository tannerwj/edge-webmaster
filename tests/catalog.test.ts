import { describe, expect, it } from "vitest";
import { submissionTool } from "../src/actions/tools";
import { catalogPage } from "../src/catalog";
import { PACKS } from "../src/packs";
import { siteTools } from "../src/sites/tools";
import { getPlaybook, playbookCatalog } from "../src/playbooks";
import { WORKFLOWS } from "../src/workflows";
import { toolDeclarations } from "../src/registry";

const all = [...PACKS.flatMap(p => p.tools), ...siteTools];
const read = siteTools.filter(t => !t.write);
const site_url = "https://studio.example.com/";

describe("compact catalog", () => {
  it("bounds startup and keeps all callable methods", () => {
    const full = toolDeclarations(all);
    const limited = toolDeclarations(read);
    expect(full.length).toBeLessThan(17000);
    expect(limited.length).toBeLessThan(5000);
    expect(full).toContain("run_approved(args:");
    expect(full).toContain("):Paid;");
    expect(limited).not.toContain("run_approved");
    for (const t of all) expect(full).toContain(t.name.slice(t.namespace.length + 1) + "(args:");
  });
  it("accepts dotted names and keeps every optional field in the full schema", () => {
    const page = catalogPage(all, { query: "sites.record_pages()" }).structuredContent;
    expect(page.tools[0]).toMatchObject({ name: "sites_record_pages", proxy: "sites.record_pages", write: true,
      inputSchema: { required: ["site_url", "pages"], properties: { observed_at: { type: "integer" } } } });
    expect(catalogPage(read, { query: "sites.record_pages" }).structuredContent.total).toBe(0);
  });
  it("pages across the granted read subset and fails closed on invalid values", () => {
    const first = catalogPage(all, { query: "", access: "read", namespace: "sites", detail: "summary", limit: 5 });
    const { total, next, tools } = first.structuredContent;
    expect(JSON.parse(first.content[0]!.text)).toEqual(tools);
    expect(total).toBe(read.length);
    expect(next).toBe(5);
    expect(tools[0]).not.toHaveProperty("inputSchema");
    expect(tools.slice(0,3).map(t => t.proxy)).toEqual(["sites.list_sites","sites.readiness","sites.check_in"]);
    const rest = catalogPage(read, { offset: next, limit: 5 }).structuredContent;
    const names = [...tools, ...rest.tools].map(t => t.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(catalogPage(read, { limit: 10 }).structuredContent.tools.map(t => t.name).slice(0,names.length));
    expect(() => catalogPage(read, { offset: -1 })).toThrow();
    expect(() => catalogPage(read, { namespace: 1 })).toThrow();
    expect(() => catalogPage(read, { limit: 51 })).toThrow();
  });
});

describe("agent handoffs", () => {
  it("ensures site methods in playbooks exist and stay within the workspace", () => {
    const methods = new Set([...siteTools, submissionTool("all")].map(t => t.name));
    const catalog = playbookCatalog();
    for (const name of Object.keys(WORKFLOWS)) {
      expect(catalog.some(p => p.name === name)).toBe(true);
      const item = getPlaybook(name, { site_url, url: site_url + "plans" });
      const uses = [...item.instructions.matchAll(/sites\.([a-z_]+)/g)];
      expect(uses.length).toBeGreaterThan(0);
      for (const [, method] of uses) expect(methods.has("sites_" + method), method).toBe(true);
      if (name !== "portfolio_review") expect(item.instructions).toContain(site_url);
    }
    expect(() => getPlaybook("site_check_in", { site_url: "https://user:password@example.com/" })).toThrow();
    expect(() => getPlaybook("url_investigation", { site_url, url: "https://other.example.com/" })).toThrow();
  });
});
