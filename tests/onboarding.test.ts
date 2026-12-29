import * as Effect from "effect/Effect";
import { describe,expect,it } from "vitest";
import { setupSites } from "../src/onboarding/parse";
import { applySetup,planSetup } from "../src/onboarding/setup";
import type { ToolCtx } from "../src/registry";

const row={site_url:"shop.example.com",name:"Maps"};
const site_url="https://shop.example.com/";
const draft={sites:[row]};

describe("portfolio setup",()=>{
  it("normalizes hosts, pages, questions and identifiers for a repeatable preview",()=>{
    const sites=setupSites({sites:[{...row,properties:{ga4:"properties/312",gsc:"sc-domain:example.com"},
      profile:{topics:["Maps","Maps"]},pages:["/",site_url,"/maps"],
      questions:["Which maps?",{question:"Which maps?",market:"India",intent:4}]}]});
    expect(sites[0]).toMatchObject({site_url,pages:[site_url,site_url+"maps"],profile:{topics:["Maps"]},
      properties:{ga4:"312"},questions:[{question:"Which maps?",intent:3},{market:"India",intent:4}]});
    expect(setupSites({sites})).toEqual(sites);
  });
  it("refuses extra fields, private locations, incompatible properties or conflicting brand labels",()=>{
    for (const patch of [{secret:"anything"},{profile:{email:"hidden"}},{properties:{clarity:site_url}},
      {properties:{gsc:"sc-domain:other.example.com"}},{profile:{competitors:["MAPS"]}},
      {profile:{aliases:["ABC"],competitors:["abc"]}},{questions:[{question:"A",private:"value"}]},
      {questions:["A","A"]},{questions:[{question:"A",intent:0}]},{pages:["//evil.example.com/"]},
      {pages:["/?email=x"]},{pages:["/inbox%40example.com"]},{pages:["/index#x"]},{pages:["https://wrong.example.com/"]}]) {
      expect(()=>setupSites({sites:[row,{...row,site_url:"two.example.com",...patch}]})).toThrow(/Website 2/);
    }
    expect(()=>setupSites({...draft,token:"bad"})).toThrow(/Omit credentials/);
  });
  it("limits the normalized request and rejects repeated hosts even with different spellings",()=>{
    expect(()=>setupSites({sites:[row,{...row,site_url}]})).toThrow(/only once/);
    expect(()=>setupSites({sites:Array(21).fill(row)})).toThrow(/1–20/);
    const questions=Array.from({length:100},(_,i)=>i+"東".repeat(500));
    expect(()=>setupSites({sites:[{...row,questions}]})).toThrow(/smaller groups/);
  });
  it("fails closed before reading storage outside unrestricted direct grants",async()=>{
    for (const restrictions of [{grants:{}},{grants:{sites:[]}},{mode:"site"},{mode:"review"}]) {
      const ctx={...restrictions,scope:"write"} as ToolCtx;
      await expect(Effect.runPromise(planSetup(ctx,draft))).rejects.toThrow(/unrestricted/);
      await expect(Effect.runPromise(applySetup(ctx,{...draft,confirm:true}))).rejects.toThrow(/unrestricted/);
    }
    await expect(Effect.runPromise(applySetup({scope:"read"} as ToolCtx,{...draft,confirm:true}))).rejects.toThrow(/write access/);
  });
});
