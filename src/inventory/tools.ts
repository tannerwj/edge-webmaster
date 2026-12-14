import { obj } from "../registry";
import { siteTool } from "../sites/definition";
import { history,receipt } from "./archive";
import { STATES } from "./model";
import { apply,preview } from "./store";

const text={type:"string"};
const number={type:"integer"};
const page={ limit:number,offset:number };
const filter={ ...page,state:{ ...text,enum:STATES } };
const record=obj({
  url:text,title:text,content_hash:{...text,description:"SHA-256 of main content"},modified_at:number,
  links:{type:"array",items:text,description:"Complete outgoing internal links. [] clears them. Omit to preserve."},
},["url"]);
const fields={
  observed_at:{...number,description:"Observation time in Unix seconds"},label:text,
  add_new:{type:"boolean",description:"Include new pages with an indexing goal. Defaults to false."},
  pages:{type:"array",items:record,minItems:1,maxItems:100},
};

export const inventoryTools=[
  siteTool("plan_inventory","Preview a partial refresh for 1–100 public pages. Include only observed titles, SHA-256 hashes, modification times or complete link lists. Use same-site public paths. Preserves goals, canonicals, evidence, omitted fields and unlisted pages. Use next as offset.",
    preview,{...fields,...filter},["observed_at","pages"]),
  siteTool("apply_inventory","Apply the exact reviewed updates atomically using run.digest from plan_inventory. Only changed pages receive revisions. Identical retries return the saved receipt.",
    apply,{...fields,digest:text},["observed_at","pages","digest"],true),
  siteTool("inventory_history","List incremental build updates and their impact on pages, links and evidence. Use next as offset.",
    history,page),
  siteTool("get_inventory_update","Read a saved inventory comparison and revision changes. Use next as offset.",
    receipt,{id:text,...filter},["id"]),
];
