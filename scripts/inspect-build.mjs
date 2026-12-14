import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { clean, inspect } from "./build-html.mjs";

const help = `Read a local public static build, without a network connection.

  node scripts/inspect-build.mjs --dir dist --site https://example.org/ [options]

  --paths html|clean|slash          Map guide.html to /guide.html, /guide or /guide/
  --include-links                   Only for complete static navigation
  --output summary|inventory|release  Show findings or print one batch of JSON
  --batch 1                         Choose a batch when the build has several
  --label "Build 42"                Label for an inventory preview

The root index.html maps to /. Nested index.html files map to directories.
Inspect all paths, titles and warnings before sharing an export. Review HTML
as a preview. HTTP responses, headers and dynamic content remain unknown.`;

function *files(dir,stats,prefix="") {
  const entries=readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name ? -1 : a.name>b.name ? 1 : 0);
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith(".") || entry.name==="node_modules") {
      stats.skipped_entries++;
      continue;
    }
    const name=prefix+entry.name;
    const path=join(dir,entry.name);
    if (entry.isDirectory()) yield* files(path,stats,name+"/");
    else if (entry.isFile() && /\.html$/i.test(entry.name)) yield {path,name};
  }
}

function target(name,site,mode) {
  if (/[?#@%\\]/.test(name) || [...name].some(c=>c.charCodeAt(0)<32)) return;
  let path=name.split("/").map(encodeURIComponent).join("/");
  if (/(^|\/)index\.html$/.test(path)) path=path.slice(0,-10);
  else if (mode!=="html") path=path.slice(0,-5)+(mode==="slash" ? "/" : "");
  const url=URL.parse(site+path);
  if (clean(url)) return url.href;
}

function batches(rows) {
  const all=[];
  let links=0,bytes=0,pages=[];
  for (const row of rows) {
    const count=row.links?.length ?? 0;
    const length=Buffer.byteLength(JSON.stringify(row))+1;
    if (length>175000) throw new Error("One page exceeds the export size. Try omitting --include-links.");
    if (pages.length===100 || links+count>2500 || bytes+length>175000) {
      all.push(pages); pages=[]; links=0; bytes=0;
    }
    pages.push(row);
    links+=count;
    bytes+=length;
  }
  if (pages.length) all.push(pages);
  return all;
}

function read(dir,site,options) {
  const urls=new Set();
  const warnings=[],inventory=[],release=[];
  const stats={ skipped_entries:0,skipped_paths:0 };
  let bytes=0;
  for (const file of files(dir,stats)) {
    const url=target(file.name,site,options.paths);
    if (!url) { stats.skipped_paths++; continue; }
    if (urls.has(url)) throw new Error("Multiple files map to "+url+". Check --paths and the actual hosting rules.");
    urls.add(url);
    const info=lstatSync(file.path);
    bytes+=info.size;
    if (!info.isFile() || info.size>2000000 || bytes>256000000 || urls.size>10000)
      throw new Error("Check a smaller static build. Limit each regular file to 2 MB and the build to 10,000 HTML files and 256 MB.");
    const html=new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(file.path));
    const parsed=inspect(html,url,options["include-links"]);
    const errorPage=/(^|\/)(?:[45]\d\d|not-found|error)\.html$/i.test(file.name);
    if (errorPage) parsed.warnings.push("check_error_page");
    if (parsed.inventory && !errorPage) inventory.push(parsed.inventory);
    release.push(parsed.release);
    if (parsed.warnings.length) warnings.push({url,issues:parsed.warnings});
  }
  if (!urls.size) throw new Error("No usable .html files. Choose a public static output directory with UTF-8 HTML.");
  return {stats,warnings,inventory:batches(inventory),release:batches(release)};
}

function options() {
  const string={type:"string"};
  const {values}=parseArgs({options:{
    dir:string,site:string,paths:{...string,default:"html"},batch:string,label:string,output:{...string,default:"summary"},
    "include-links":{type:"boolean",default:false},help:{type:"boolean",short:"h"},
  }});
  if (values.help) return;
  const url=URL.parse(values.site ?? "");
  if (!values.dir || !clean(url) || url.href!==url.origin+"/" ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(url.hostname))
    throw new Error("Specify --dir and --site https://example.org/.");
  if (!["html","clean","slash"].includes(values.paths) || !["summary","inventory","release"].includes(values.output))
    throw new Error("Check --paths and --output.");
  if ((values.label ?? "").length>160) throw new Error("Use a label of at most 160 characters.");
  const dir=resolve(values.dir);
  if (!lstatSync(dir).isDirectory()) throw new Error("Choose a local output directory. Symlinks are skipped.");
  return {...values,dir,site:url.href};
}

function run() {
  const args=options();
  if (!args) return help;
  const {stats,warnings,inventory,release}=read(args.dir,args.site,args);
  const count=lists=>lists.reduce((n,pages)=>n+pages.length,0);
  if (args.output==="summary") return {
    site_url:args.site,paths:args.paths,include_links:args["include-links"],...stats,
    inventory_pages:count(inventory),inventory_batches:inventory.length,release_pages:count(release),release_batches:release.length,warnings,
  };
  const parts=args.output==="inventory" ? inventory : release;
  const part=Number(args.batch ?? 1);
  if (!parts.length) throw new Error("No eligible pages in this export. Review the summary.");
  if ((parts.length>1 && args.batch===undefined) || !Number.isInteger(part) || part<1 || part>parts.length)
    throw new Error("Choose --batch 1 through "+parts.length+" for this output.");
  const pages=parts[part-1];
  if (warnings.length || stats.skipped_paths) console.error("Review build warnings with --output summary before sharing.");
  if (args.output==="release") return pages;
  return {site_url:args.site,label:args.label ?? "Static build "+part+" of "+parts.length,
    observed_at:Math.floor(Date.now()/1000),pages};
}

try {
  const output=run();
  console.log(typeof output==="string" ? output : JSON.stringify(output));
} catch (error) {
  console.error(error.code?.startsWith("E") ? "Could not read this build or its options." : error.message);
  console.error("Run with --help for usage.");
  process.exitCode=1;
}
