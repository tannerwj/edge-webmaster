import { describe, expect, it } from "vitest";
import { analyze } from "../src/inventory/diff";
import { input } from "../src/inventory/input";
import type { Current, Patch } from "../src/inventory/model";

const site="https://build.example.org/";
const hash="1".repeat(64);
const old:Current={url:site,title:"Title",content_hash:hash,modified_at:42,revision:3,expectation:"index",
  observed_at:101,evidence_count:3,targets:1,links_known:1,link_count:2,links:[site+"a",site+"b"]};
const read=(page:Partial<Patch>,previous:Current=old)=>analyze(input({observed_at:105,pages:[{url:"/",...page}]},site),[previous]);

describe("incremental inventory",()=>{
  it("normalizes public paths and explicitly checked empty links",()=>{
    const batch=input({observed_at:105,pages:[{url:"/",links:["/a",site+"a","/"]},{url:"/c",links:[]}]},site);
    expect(batch.pages).toEqual([{url:site,links:[site+"a"]},{url:site+"c",links:[]}]);
    expect(analyze(batch,[old]).summary).toMatchObject({update:1,skip:1,links_removed:1});
    expect(analyze({...batch,add_new:true},[old]).summary.add).toBe(1);
  });
  it("keeps identical values out of the write set, independent of link order",()=>{
    expect(read({title:"Title",links:["/b","/a"],content_hash:hash,modified_at:42}).summary).toMatchObject({update:0,unchanged:1,targets:0});
    expect(read({title:"New"}).summary).toMatchObject({update:1,links_removed:0,targets:1,evidence_pages:1});
    expect(read({title:"New"}).rows[0]?.links).toBeUndefined();
    expect(read({links:[]}).summary.links_removed).toBe(2);
    expect(read({links:[]},{...old,links:[],links_known:0,link_count:0}).rows[0]?.links).toMatchObject({before:null,after:0});
  });
  it("protects goals, owner fields and existing out-of-scope links",()=>{
    const blocked=read({modified_at:21,links:[]},{...old,observed_at:200,expectation:"gone",link_count:3});
    expect(blocked.rows[0]?.issues).toEqual(["older","regression","links","retired"]);
    expect(blocked.rows[0]?.links).toBeUndefined();
    for (const extra of [{expectation:"index"},{canonical:site},{evidence:[]},{intent:5},{topic:"x"},{modified_at:null},{title:""},{links:null},
      {title:"ok",links:["//host"]},{links:["https://other.example.org/"]},{links:["/x?token"]},{content_hash:"short"},{}])
      expect(()=>input({observed_at:105,pages:[{url:site,...extra}]},site)).toThrow();
  });
  it("caps requests and requires a concrete observation date",()=>{
    const page={url:"/",title:"New"};
    expect(()=>input({pages:[page]},site)).toThrow();
    expect(()=>input({observed_at:105,pages:[page,{...page,url:site}]},site)).toThrow(/one observation/i);
    expect(()=>input({observed_at:105,pages:Array(101).fill(page)},site)).toThrow();
    const links=Array.from({length:250},(_,i)=>"/t"+i);
    const pages=Array.from({length:11},(_,i)=>({url:"/"+i,links}));
    expect(()=>input({observed_at:105,pages},site)).toThrow(/2,500/);
  });
});
