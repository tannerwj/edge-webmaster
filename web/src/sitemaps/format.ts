import type { Entry, Kind } from "../../../src/sitemaps/model";
import { lines } from "../sites/client";

function single(parent:Element, name:string, required:boolean) {
  const items = Array.from(parent.children).filter(node=>node.namespaceURI===parent.namespaceURI && node.localName===name);
  const text = items[0]?.textContent?.trim();
  if (items.length>1 || items[0]?.childElementCount || ((required || items.length) && !text))
    throw new Error("Each entry needs one plain loc and at most one nonempty lastmod.");
  return text;
}

function fromXml(source:string):{kind:Kind; entries:Entry[]} {
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source)) throw new Error("Remove document type, entity or stylesheet declarations first.");
  const doc = new DOMParser().parseFromString(source,"application/xml");
  const root = doc.documentElement;
  if (doc.querySelector("parsererror") || !["urlset","sitemapindex"].includes(root.localName))
    throw new Error("Choose a well-formed XML urlset or sitemapindex.");
  if (root.namespaceURI && !/^https?:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9$/.test(root.namespaceURI))
    throw new Error("Use the standard sitemap namespace.");
  const list = root.localName==="urlset";
  const entries = Array.from(root.children).map((node,i)=>{
    if (node.namespaceURI!==root.namespaceURI || node.localName!==(list ? "url" : "sitemap"))
      throw new Error("Unexpected element at entry "+(i+1)+".");
    return { url:single(node,"loc",true)!,lastmod:single(node,"lastmod",false) };
  });
  return {kind:list ? "urlset" : "index",entries};
}

export function parseFile(source:string) {
  const body = source.trim();
  const data = body.startsWith("<") ? fromXml(body) : {kind:"urlset" as const,entries:lines(body).map(url=>({url}))};
  if (!data.entries.length || data.entries.length>1000) throw new Error("Check 1–1,000 entries at a time.");
  if (new TextEncoder().encode(JSON.stringify(data)).length>235000) throw new Error("This file has too much URL data. Check a smaller partial list.");
  return data;
}

const escapeXml = (s:string)=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&apos;");

export function asXml(entries:Entry[]) {
  const rows = entries.map(p=>"  <url><loc>"+escapeXml(p.url)+"</loc>"+(p.lastmod ? "<lastmod>"+escapeXml(p.lastmod)+"</lastmod>" : "")+"</url>");
  return ['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',...rows,"</urlset>",""].join("\n");
}

export function download(contents:string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([contents],{type:"application/xml"}));
  a.download="sitemap.xml";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
}
