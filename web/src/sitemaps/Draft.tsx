import { useState } from "react";
import type { Entry } from "../../../src/sitemaps/model";
import { CopyButton } from "../components/CopyButton";
import { field, workspace } from "../sites/client";
import { quantity, useAction } from "../sites/shared";
import { asXml,download } from "./format";

type Result = { entries:Entry[]; version:string; total:number; next:number|null; coverage:string; excluded:Record<string,number> };

export function Draft({ site }: {site:string}) {
  const [data, show] = useState<Result>();
  const { submit,busy,status } = useAction();
  const xml = data ? asXml(data.entries) : "";
  return <details className="card">
    <summary>Draft XML from inventory</summary>
    <p>Build a local draft for one directory. Check the canonical, eligibility and true modification date of every URL before publishing.</p>
    <form className="open-page" onChange={()=>show(undefined)} onSubmit={submit(async form=>{
      show(undefined);
      const query = {site_url:site,directory:field(form,"directory"),limit:100};
      const first = await workspace<Result>("sitemap_draft",query);
      let next = first.next;
      const entries = [...first.entries];
      while (next!=null) {
        const page = await workspace<Result>("sitemap_draft",{...query,offset:next,version:first.version});
        entries.push(...page.entries);
        next=page.next;
      }
      show({...first,entries});
    })}>
      <input disabled={busy} aria-label="Draft directory" name="directory" defaultValue="/" maxLength={700} />
      <button disabled={busy}>{busy ? "Preparing…" : "Build draft"}</button>{status}
    </form>
    {data && <>
      <p>{quantity(data.total,"eligible URL")} · {Object.values(data.excluded).reduce((a,b)=>a+b,0)} excluded</p>
      <small>{data.coverage}</small>
      {data.total>0 && <>
        <textarea readOnly rows={6} value={xml} aria-label="XML preview" />
        <div className="row"><CopyButton value={xml} label="Copy XML" />
          <button className="ghost btn-small" onClick={()=>download(xml)}>Download sitemap.xml</button></div>
      </>}
    </>}
  </details>;
}
