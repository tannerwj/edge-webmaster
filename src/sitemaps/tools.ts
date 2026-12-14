import { obj } from "../registry";
import { siteTool } from "../sites/definition";
import { KINDS, VIEWS } from "./model";
import { draft } from "./draft";
import { status } from "./status";
import { getSitemap, history, preview } from "./store";

const text = { type:"string" };
const number = { type:"integer" };
const page = { limit:number,offset:number };
const read = { ...page,view:{ ...text,enum:VIEWS } };
const file = {
  sitemap_url:text,kind:{ ...text,enum:KINDS },directory:text,complete:{ type:"boolean" },
  entries:{ type:"array",items:obj({url:text,lastmod:text},["url"]) },
};

export const sitemapTools = [
  siteTool("check_sitemap","Preview 1–1,000 supplied sitemap entries against current inventory and the previous file. Absolute, same-host public HTTPS URLs only. Set complete only for an exhaustive directory URL set. kind index checks child files. Default view issues. No fetching or saving.",
    (ctx,args)=>preview(ctx,args,false),{ ...file,...read },["sitemap_url","entries"]),
  siteTool("save_sitemap","Archive the same entries and scope with file.digest and file.revision from check_sitemap. No inventory edits, publishing or submission.",
    (ctx,args)=>preview(ctx,args,true),{ ...file,revision:number,digest:text },["sitemap_url","entries","revision","digest"],true),
  siteTool("list_sitemaps","List latest saved files on this host. Pass next as after. Supply sitemap_url for history and use next as before.",
    history,{ sitemap_url:text,before:number,after:text,limit:number }),
  siteTool("get_sitemap","Reconcile a saved file with current inventory and the previous comparable version. Use view listed or untracked before adding reviewed URLs. Pass next as offset.",
    getSitemap,{ sitemap_url:text,revision:number,...read },["sitemap_url"]),
  siteTool("sitemap_status","Read Google and Bing sitemap processing status for the linked properties on this exact host. Uses provider quota. Does not fetch files or submit URLs.",
    status,{ providers:{ type:"array",items:{ ...text,enum:["gsc","bing"] } } }),
  siteTool("sitemap_draft","Draft URL and lastmod entries from the current public indexable inventory under a directory. Follow next as offset with the same version. Review before publishing.",
    draft,{ directory:text,version:text,...page }),
];
