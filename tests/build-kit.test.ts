import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { inspect } from "../scripts/build-html.mjs";
import { input } from "../src/inventory/input";
import { normalizeManifest } from "../src/releases/input";

const root=mkdtempSync(join(tmpdir(),"public-build-"));
const site="https://static.example.org/";
const url=site+"pricing/";
const cli=["scripts/inspect-build.mjs","--dir",root,"--site",site];
const read=(...args:string[])=>JSON.parse(execFileSync(process.execPath,[...cli,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}));
afterEach(()=>rmSync(root,{recursive:true,force:true}));
const file=(name:string,html:string)=>writeFileSync(join(root,name),html);

it("extracts normalized main text hashes and static observations without disclosing scripts or content",()=>{
  const html='<title>A &amp; B</title><link rel="canonical" href="."><main>  A <em>real</em> example '+
    '<nav>ignore</nav><form>hidden</form><div hidden>private</div></main><script>throw new Error("ignore")</script>'+
    '<a href="../plans#faq">Here</a><a href="https://other.example.org/">there</a><a href="#here">self</a>';
  const data=inspect(html,url,true);
  expect(data.inventory).toMatchObject({title:"A & B",url,links:["/plans"],content_hash:createHash("sha256").update("A real example").digest("hex")});
  expect(data.release.canonical).toBe(url);
  expect(JSON.stringify(data)).not.toMatch(/ignore|private|throw|real example|other.example/);
  const release:Record<string,unknown>=data.release;
  for (const k of ["status","robots_allowed","schema_errors","noindex"]) expect(release[k]).toBeUndefined();
  const withoutLinks=inspect(html,url,false).inventory;
  expect(withoutLinks).toMatchObject({url});
  expect(withoutLinks?.links).toBeUndefined();
});

it("withholds ambiguous navigation, hidden pages and noncanonical inventory suggestions",()=>{
  const base='<title>D</title>';
  const filtered=inspect(base+'<a href="/valid/">public</a><a href="/x?personal">skip</a>',url,true);
  expect(filtered.inventory).toMatchObject({url});
  expect(filtered.inventory?.links).toBeUndefined();
  expect(filtered.warnings).toContain("incomplete_links");
  for (const element of ['<base href="https://elsewhere.example.org/">','<meta name="Robots" content="NOINDEX, follow">',
    '<meta name="Googlebot" content="none">','<link rel="canonical" href="/elsewhere">',
    '<link rel="canonical" href="/pricing/"><link rel="canonical" href="/pricing/">']) expect(inspect(base+element,url,true).inventory).toBeUndefined();
  expect(inspect(base+'<script type="application/ld+json">{x}</script>',url,false).release.schema_errors).toBe(1);
  expect(inspect(base+'<base href="/shop/"><a href="here">Go</a>',url,true).inventory?.links).toEqual(["/shop/here"]);
});

it("maps files to both accepted API formats, skips links on disk and never reads hidden directories",()=>{
  mkdirSync(root,{recursive:true});
  mkdirSync(join(root,"checkout"));
  mkdirSync(join(root,".private"));
  file("index.html","<title>Home</title><a href='/offer'>Go</a>");
  file("offer.html","<title>Offer</title>");
  file("checkout/index.html","<title>Checkout</title><meta name=robots content=noindex>");
  file("404.html","<title>Not found</title>");
  file(".private/key.html","<title>Do not include</title>");
  file("private@example.org.html","<title>A</title>");
  symlinkSync(join(root,".private/key.html"),join(root,"shortcut.html"));
  const result=read("--paths","clean");
  expect(result).toMatchObject({skipped_entries:2,skipped_paths:1,inventory_pages:2,release_pages:4});
  const inventory=read("--include-links","--paths","clean","--output","inventory");
  expect(input(inventory,site).pages).toEqual([{url:site,title:"Home",links:[site+"offer"]},{url:site+"offer",title:"Offer",links:[]}]);
  const pages=read("--paths","slash","--output","release");
  const release=normalizeManifest(site,{pages});
  expect(release.pages.some(p=>p.url===site+"checkout/" && p.noindex)).toBe(true);
  expect(release.pages.some(p=>p.url===site+"offer/")).toBe(true);
  expect(JSON.stringify(pages)).not.toMatch(/key.html|shortcut|private/);
  file("checkout.html","<title>X</title>");
  const duplicate=spawnSync(process.execPath,[...cli,"--paths","slash"],{encoding:"utf8"});
  expect(duplicate.status).toBe(1);
  expect(duplicate.stderr).toContain("Multiple files");
});

it("never silently drops the rest of a multi-batch export",()=>{
  mkdirSync(root,{recursive:true});
  for (let i=0;i<101;i++) file(i+".html","<title>Page "+i+"</title>");
  expect(read().inventory_batches).toBe(2);
  expect(()=>read("--output","inventory")).toThrow();
  expect(read("--output","inventory","--batch","2").pages).toHaveLength(1);
});
