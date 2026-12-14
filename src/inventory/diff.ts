import { STATES, type Batch, type Current, type Difference, type Issue, type Patch, type Stats } from "./model";

function differences(a:string[],b:string[]) {
  const known = new Set(b);
  return a.filter(value=>!known.has(value));
}

function compareLinks(values:string[],old?:Current):Difference["links"] {
  const before = old?.links_known ? old.links : [];
  const added = differences(values,before);
  const removed = differences(before,values);
  if (old?.links_known && !added.length && !removed.length) return;
  return { before:old?.links_known ? before.length : null,after:values.length,
    added:added.length,removed:removed.length,added_examples:added.slice(0,3),removed_examples:removed.slice(0,3) };
}

function conflicts(page:Patch,at:number,old?:Current) {
  const reasons:Issue[]=[];
  if (!old) return reasons;
  if (old.observed_at>at) reasons.push("older");
  if (old.modified_at && page.modified_at && old.modified_at>page.modified_at) reasons.push("regression");
  if (page.links && old.link_count!==old.links.length) reasons.push("links");
  if (old.expectation==="gone" || old.expectation==="redirect") reasons.push("retired");
  return reasons;
}

function compare(page:Patch,batch:Batch,old?:Current):Difference {
  const issues=conflicts(page,batch.observed_at,old);
  const row:Difference={ url:page.url,issues,revision:old?.revision ?? 0,state:"unchanged",
    evidence_count:old?.evidence_count ?? 0,targets:old?.targets ?? 0 };
  if (page.title!==undefined && page.title!==old?.title) row.title={before:old?.title || null,after:page.title};
  if (page.content_hash && page.content_hash!==old?.content_hash) row.content_hash={before:old?.content_hash || null,after:page.content_hash};
  if (page.modified_at && page.modified_at!==old?.modified_at) row.modified_at={before:old?.modified_at ?? null,after:page.modified_at};
  if (page.links && !issues.includes("links")) row.links=compareLinks(page.links,old);
  if (issues.length) row.state="blocked";
  else if (!old) row.state=batch.add_new ? "add" : "skip";
  else if (row.title || row.content_hash || row.modified_at || row.links) row.state="update";
  return row;
}

export const changed=(row:Difference)=>row.state==="add" || row.state==="update";

export function analyze(batch:Batch,baseline:Current[]) {
  const old=new Map(baseline.map(r=>[r.url,r]));
  const rows=batch.pages.map(p=>compare(p,batch,old.get(p.url)));
  const summary:Stats={add:0,update:0,skip:0,blocked:0,unchanged:0,links_added:0,links_removed:0,evidence_pages:0,targets:0};
  for (const item of rows) {
    summary[item.state]++;
    if (!changed(item)) continue;
    summary.links_added+=item.links?.added ?? 0;
    summary.links_removed+=item.links?.removed ?? 0;
    summary.evidence_pages+=Number(item.evidence_count>0);
    summary.targets+=item.targets;
  }
  rows.sort((a,b)=>STATES.indexOf(a.state)-STATES.indexOf(b.state) || a.url.localeCompare(b.url));
  return {summary,rows};
}
