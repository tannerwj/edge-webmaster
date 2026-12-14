import { choice, integer, textField } from "../sites/validate";
import type { Args } from "../sites/store";
import { isRecord, OpError } from "../util";
import { indexOf, type Inventory } from "./data";
import { analyze, type Network } from "./graph";
import { CHANGES, type Edit, type Impact, type Outcome, type Simulation } from "./model";
import { routeFor, scope, statistics } from "./routes";

function parseEdit(data: Inventory, raw: unknown) {
  if (!isRecord(raw)) throw new OpError("Use an action, a source and a destination for a link change.");
  const action = choice(raw.action,CHANGES);
  const from = indexOf(data,raw.from);
  if (action==="retire") {
    if (from===data.root || raw.to!=null) throw new OpError("Retire a non-entry page without a destination.");
    return { action,from,to:-1 };
  }
  const to = indexOf(data,raw.to);
  if (from===to) throw new OpError("Choose a different destination.");
  if (!data.pages[from]!.links_known) throw new OpError("Record this source page’s actual outgoing links first.");
  const exists = data.edges[from]!.includes(to);
  if (exists !== (action==="remove")) throw new OpError(exists ? "This link already exists." : "No such link was recorded.");
  return { action,from,to };
}

function editGraph(data: Inventory, raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length>25) throw new OpError("Supply 1–25 proposed changes.");
  const parsed = raw.map(entry=>parseEdit(data,entry));
  const retired = new Set(parsed.filter(c=>c.action==="retire").map(c=>c.from));
  const edges = data.edges.map((targets,i)=>new Set(retired.has(i) ? [] : targets.filter(t=>!retired.has(t))));
  const touched = new Set<string>();
  const changes: Edit[] = [];
  for (const { action,from,to } of parsed) {
    const key = from+"-"+to;
    if (touched.has(key)) throw new OpError("Only one proposed change per page or directed link.");
    touched.add(key);
    if (to>=0 && (retired.has(from) || retired.has(to))) throw new OpError("Retiring a page already removes all its links. Use other endpoints.");
    if (action==="remove") edges[from]!.delete(to);
    if (action==="add") edges[from]!.add(to);
    changes.push({ action,from:data.pages[from]!.url,to:data.pages[to]?.url });
  }
  return { retired,changes,edges:edges.map(row=>[...row].sort((a,b)=>a-b)) };
}

function outcome(i: number, before: Network, after: Network, retired: Set<number>): Outcome | undefined {
  if (retired.has(i)) return "retired";
  const a = before.depth[i]!;
  const b = after.depth[i]!;
  if (a===b) {
    if (before.gate[i]!==after.gate[i] || before.dependents[i]!==after.dependents[i]) return "dependency";
    return;
  }
  if (b===-1) return "lost";
  if (a===-1) return "reached";
  return a<b ? "farther" : "closer";
}

function differences(data: Inventory, before: Network, after: Network, retired: Set<number>) {
  const outcomes = { lost:0,farther:0,retired:0,reached:0,closer:0,dependency:0 };
  const affected: Impact[] = [];
  data.pages.forEach((p,i) => {
    const kind = outcome(i,before,after,retired);
    if (!kind) return;
    outcomes[kind]++;
    affected.push({
      url:p.url, intent:p.intent, outcome:kind, before:before.depth[i]===-1 ? null : before.depth[i]!,
      after:after.depth[i]===-1 ? null : after.depth[i]!, dependents_before:before.dependents[i]!,
      dependents_after:after.dependents[i]!, required_before:data.pages[before.gate[i]!]?.url ?? null,
      required_after:data.pages[after.gate[i]!]?.url ?? null,
    });
  });
  const order = Object.keys(outcomes);
  affected.sort((a,b)=>order.indexOf(a.outcome)-order.indexOf(b.outcome) || b.intent-a.intent || a.url.localeCompare(b.url));
  return { outcomes,affected };
}

export function pageRange(args: Args, total: number) {
  const offset = integer(args.offset ?? 0,0,1500,"Offset");
  const end = offset + integer(args.limit ?? 12,1,50,"Limit");
  return { offset,end,next:end<total ? end : null };
}

export function checkVersion(data: Inventory, args: Args) {
  const wanted = textField(args.version,"Link map version",64);
  if (wanted && data.version!==wanted) throw new OpError("The link inventory changed. Reload the map and check your proposed changes.");
}

export function simulate(data: Inventory, args: Args): Simulation {
  checkVersion(data,args);
  const { edges,retired,changes } = editGraph(data,args.changes);
  const before = analyze(data.edges,data.root);
  const after = analyze(edges,data.root);
  const { outcomes,affected } = differences(data,before,after,retired);
  const total = affected.length;
  const { offset,end,next } = pageRange(args,total);
  return {
    ...scope(data),before:statistics(data,before),after:statistics(data,after,retired),outcomes,changes,
    total,next,affected:affected.slice(offset,end),route:routeFor(data,after,args.url,retired),
  };
}
