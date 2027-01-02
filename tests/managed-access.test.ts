import { describe, expect, it } from "vitest";
import { consentSettings } from "../src/agent-consent";
import { catalogPage } from "../src/catalog";
import { executionError } from "../src/execution-error";
import { BindingError } from "../src/effects/program";
import { restricted, storedPermission } from "../src/policy";
import { permittedSubmissions } from "../src/actions/model";
import { submissionTool } from "../src/actions/tools";
import { OpError } from "../src/util";
import { profileFor } from "../src/sites/validate";
import { suggestions } from "../src/visibility/prompts";

const root = "https://library.example.com/";
const grants = { sites: [root], bing: [root] };
const permission = { mode: "site", scope: "write", grants, submissions: "all" } as const;

function consent(fields: Record<string, string>) {
  const form = new FormData();
  for (const [name, value] of Object.entries({ access: "5|" + root, scope: "read", ...fields })) form.set(name, value);
  return consentSettings(form);
}

describe("website delegation", () => {
  it("ignores stale hidden inputs when the owner changes access level", () => {
    const hidden = { bing:"on", gsc:"domain_cloudflare", ga4:"123", submissions:"all", parent:"456" };
    const site = { mode:"site", site_url:root, revision:5 };
    expect(consent({ ...hidden, level:"managed" })).toEqual({ ...site, scope:"write", preset:"managed", analytics_account:"456" });
    expect(consent({ ...hidden, level:"review" })).toEqual({ ...site, scope:"write", preset:"review", analytics_account:"456" });
    expect(consent({ ...hidden, level:"read" })).toEqual({ ...site, scope:"read" });
    expect(consent({ ...hidden, level:"managed", access:"direct" })).toEqual({ mode:"direct", scope:"read" });
    expect(() => consent({ level:"unknown" })).toThrow();
  });
  it("keeps hidden domain inputs out of single and multi-website consent", () => {
    const options = { level:"managed", domain:"fresh.example.org", selected:"3|"+root, domains:"new.example.org\r\ntwo.example.org " };
    expect(consent({ ...options, access:"new" })).toEqual({
      mode:"site", scope:"write", site_url:options.domain, revision:0, preset:"managed", analytics_account:"" });
    const result = consent({ ...options, access:"multiple", level:"read" });
    expect(result).toEqual({ mode:"site",scope:"read",websites:[
      {site_url:root,revision:3,scope:"read"}, {site_url:"new.example.org",revision:0,scope:"read"},
      {site_url:"two.example.org",revision:0,scope:"read"},
    ] });
    expect(consent(options)).not.toHaveProperty("websites");
  });
  it("does not grant submissions to existing connections or malformed policies", () => {
    expect(restricted(storedPermission(permission).policy)).toEqual(permission);
    expect(restricted({ ...permission, submissions:undefined })).not.toHaveProperty("submissions");
    for (const test of [{scope:"read"},{mode:"review"},{mode:"direct"},{submissions:"*"},
      {submissions:true},{submissions:null},{grants:{sites:[]}}]) expect(restricted({...permission,...test})).toBeNull();
  });
  it("intersects each permission with the saved links visible to the connection", () => {
    expect(permittedSubmissions("all",{bing:root})).toEqual(["bing_submit_sitemap","bing_submit_urls"]);
    expect(permittedSubmissions("sitemaps",{indexnow:root})).toEqual([]);
    expect(permittedSubmissions(undefined,{bing:root})).toEqual([]);
    expect(permittedSubmissions("all",{})).toEqual([]);
  });
  it("explains unavailable methods without adding them to the callable catalog", () => {
    const page = catalogPage([], {query:" GA4.create_property() "});
    expect(page.structuredContent.tools).toEqual([]);
    expect(page.structuredContent.unavailable[0]).toMatchObject({proxy:"ga4.create_property", available:false,
      required_grant:{mode:"site",scope:"write",parent_account_required:true}});
    expect(page.content[0]?.text).toContain("parent Google Analytics account");
    expect(JSON.parse(page.content[0]!.text)[0]).toMatchObject({available:false,requested_method:"ga4.create_property"});
    expect(catalogPage([], {namespace:"ga4"}).structuredContent.unavailable).toHaveLength(2);
    expect(catalogPage([], {namespace:"ga4",access:"read"}).structuredContent.unavailable).toEqual([]);
    expect(catalogPage([submissionTool("all")],{query:"sites.submit_action"}).structuredContent.unavailable).toEqual([]);
    for (const [query,alternative] of [["ga4.run_realtime_report","sites.realtime"],["bing.get_url_info","sites.inspect_pages"],["gsc.inspect_url","sites.inspect_pages"]]) {
      const denied = catalogPage([],{query,access:"read"}).structuredContent;
      expect(denied.tools).toEqual([]);
      expect(denied.unavailable[0]).toMatchObject({available:false,alternative,required_grant:{scope:"read",mode:"direct"}});
    }
    expect(catalogPage([],{query:"ga4.unknown"}).structuredContent.unavailable).toEqual([]);
  });
});

describe("execution failures", () => {
  it("provides a reference and conservative retry guidance without echoing provider errors", () => {
    const reply = executionError(new BindingError("platform", new Error("private diagnostics")));
    expect(reply.structuredContent).toMatchObject({code:"sandbox_execution_failed",execution_state:"unknown"});
    expect(reply.structuredContent).toMatchObject({retryable:false,retry_policy:"check_receipts_first"});
    for (const failure of [executionError(new Error(),true),executionError(new OpError("Timeout"),false,true)]) {
      expect(failure.structuredContent).toMatchObject({retryable:true,retry_policy:"retry_once"});
    }
    expect(executionError(new SyntaxError(),true,true).structuredContent).toMatchObject({retryable:false,retry_policy:"fix_code"});
    expect(reply.content[0]?.text).toContain(reply.structuredContent.reference);
    expect(reply.content[0]?.text).toContain("read-only batch");
    expect(reply.content[0]?.text).toContain("sites.get_action");
    expect(JSON.stringify(reply)).not.toContain("private diagnostics");
    expect(executionError(new OpError("timed out")).structuredContent.code).toBe("sandbox_timeout");
    expect(executionError(new Error("private"),true).structuredContent.execution_state).toBe("not_started");
    expect(executionError(new SyntaxError("private")).structuredContent.code).toBe("invalid_javascript");
  });
});

it("curates media suggestions and distinguishes questions from category labels", () => {
  const topics = ["book adaptations","movies based on books","TV series based on books","upcoming adaptations","where to watch","release calendar"];
  const profile = profileFor({ question_style:"media",market:"United States, English",topics });
  const titles = ["Fourth Wing","The Nightingale","Great Expectations","Emma","Persuasion","Rebecca","Dune","Frankenstein"];
  const questions = suggestions(profile,"Library",{ year:2027, titles }).map(x=>x.question);
  expect(questions.length).toBeLessThanOrEqual(10);
  expect(new Set(questions).size).toBe(questions.length);
  expect(questions).toContain("What is Fourth Wing based on?");
  expect(questions).toContain("When does The Nightingale release in the United States?");
  expect(questions).toContain("What book adaptations are coming out in 2027?");
  expect(questions.join(" ")).not.toMatch(/, English|what where|what release calendar|what upcoming/i);
  expect(titles.every(t=>questions.filter(q=>q.includes(t)).length===1)).toBe(true);
});
