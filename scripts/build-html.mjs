import { createHash } from "node:crypto";
import { parse } from "parse5";

const attr=(node,name)=>node.attrs?.find(a=>a.name===name)?.value.trim() ?? "";
const has=(node,name)=>node.attrs?.some(a=>a.name===name);
const split=(value)=>value.toLowerCase().split(/[\s,]+/);
function *walk(root,exclude) {
  const stack=[root];
  while (stack.length) {
    const node=stack.pop();
    if (exclude?.(node)) continue;
    yield node;
    const children=node.childNodes ?? [];
    for (let i=children.length-1;i>=0;i--) stack.push(children[i]);
  }
}

function text(root,exclude) {
  const words=[];
  for (const node of walk(root,exclude)) if (node.nodeName==="#text") words.push(node.value);
  return words.join(" ").replace(/\s+/gu," ").trim();
}

const ignore=new Set(["script","style","nav","form","noscript","svg","template","footer","aside"]);
function hash(nodes) {
  if (nodes.length!==1) return;
  const source=text(nodes[0],node=>ignore.has(node.tagName) || has(node,"hidden") || attr(node,"aria-hidden")==="true");
  if (source) return createHash("sha256").update(source.normalize("NFC")).digest("hex");
}

export function clean(url) {
  return url && url.protocol==="https:" && !url.port && !url.username && !url.password && !url.pathname.startsWith("//") &&
    url.href.length<=600 && !/[?#@]|%40/i.test(url.href);
}

function canonical(head,base,warnings) {
  const tags=head.filter(n=>n.tagName==="link" && split(attr(n,"rel")).includes("canonical"));
  if (!tags.length) return "";
  const href=attr(tags[0],"href");
  const target=base && href && URL.parse(href,base);
  if (tags.length===1 && clean(target)) return target.href;
  warnings.push("canonical_unknown");
}

function links(tags,origin,base,url,warnings) {
  if (!base) return;
  const found=new Set();
  for (const node of tags) {
    if (!["a","area"].includes(node.tagName) || !has(node,"href")) continue;
    const link=URL.parse(attr(node,"href"),base);
    if (link && link.origin!==origin) continue;
    if (link) link.hash="";
    if (!clean(link)) {
      warnings.push("incomplete_links");
      return;
    }
    if (link.href!==url) found.add(link.pathname);
    if (found.size>250) {
      warnings.push("too_many_links");
      return;
    }
  }
  return [...found].sort((a,b)=>a<b ? -1 : a>b ? 1 : 0);
}

function invalidJson(nodes) {
  let errors=0;
  for (const node of nodes) {
    if (node.tagName!=="script" || attr(node,"type").toLowerCase().split(";")[0]!=="application/ld+json") continue;
    try { JSON.parse(node.childNodes.map(n=>n.value).join("")); }
    catch { errors++; }
  }
  return errors;
}

export function inspect(html,url,includeLinks) {
  const nodes=[...walk(parse(html))].filter(n=>n.tagName);
  const head=nodes.find(n=>n.tagName==="head")?.childNodes ?? [];
  const warnings=[];
  const rawBase=head.find(n=>n.tagName==="base" && has(n,"href"));
  const origin=new URL(url).origin;
  const base=rawBase ? URL.parse(attr(rawBase,"href"),url) : new URL(url);
  const local=base && base.origin===origin && clean(base) ? base : null;
  if (!local) warnings.push("check_base");
  const preferred=canonical(head,local,warnings);
  const title=text(head.find(n=>n.tagName==="title") ?? {});
  const meta=nodes.filter(n=>n.tagName==="meta");
  const excludes=n=>split(attr(n,"content")).some(token=>token==="noindex" || token==="none");
  const generic=meta.some(n=>attr(n,"name").toLowerCase()==="robots" && excludes(n));
  const specific=meta.some(n=>/bot/i.test(attr(n,"name")) && excludes(n));
  const errors=invalidJson(nodes);
  const release={url,has_title:!!title,canonical:preferred,noindex:generic || undefined,schema_errors:errors || undefined};
  if (errors) warnings.push("invalid_json_ld");
  if (generic || specific) warnings.push("check_noindex");
  if (preferred && preferred!==url) warnings.push("different_canonical");
  if (title.length>300) warnings.push("long_title");
  const inventory={url,title:title.length<=300 && title || undefined,
    content_hash:hash(nodes.filter(n=>n.tagName==="main")),
    links:includeLinks ? links(nodes,origin,local,url,warnings) : undefined};
  const measured=inventory.title || inventory.content_hash || inventory.links;
  const eligible=measured && local && !generic && !specific && preferred!==undefined && (!preferred || preferred===url);
  if (!measured) warnings.push("no_observations");
  return {release,inventory:eligible ? inventory : undefined,warnings};
}
