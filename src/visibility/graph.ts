import type { ToolCtx } from "../registry";
import { getSite, type Args } from "../sites/store";
import { choice, integer, textField } from "../sites/validate";
import { observations } from "./answers";
import type { Observation } from "./model";

export const TYPES = ["brand", "publisher", "attribute", "prompt", "engine"] as const;
type Kind = typeof TYPES[number];

export interface Node {
  type: Kind;
  name: string;
}

export interface Neighbor extends Node {
  count: number;
  examples: string[];
  recommendations: number;
  reviewed: number;
}

function nodes(row: Observation): Node[] {
  const hosts = new Set(row.citations.map(c => new URL(c).hostname));
  const attributes = new Set(row.review?.associations.flatMap(a => a.attributes));
  return [
    { type: "prompt", name: row.question }, { type: "engine", name: row.engine },
    ...row.mentions.map(name => ({ type: "brand" as const, name })),
    ...Array.from(hosts, name => ({ type: "publisher" as const, name })),
    ...Array.from(attributes, name => ({ type: "attribute" as const, name })),
  ];
}

function related(node: Node, target: Node, row: Observation) {
  if (node.type === target.type && node.name === target.name) return false;
  if (node.type === "brand" && target.type === "attribute")
    return row.review?.associations.some(a => a.brand === node.name && a.attributes.includes(target.name));
  if (target.type === "brand" && node.type === "attribute")
    return row.review?.associations.some(a => a.brand === target.name && a.attributes.includes(node.name));
  return true;
}

export function focusGraph(rows: Observation[], focus: Node, limit: number) {
  const graph = new Map<string, Neighbor>();
  let count = 0;
  const examples: string[] = [];
  for (const row of rows) {
    const entries = nodes(row);
    if (!entries.some(n => n.type === focus.type && n.name === focus.name)) continue;
    count++;
    if (examples.length < 8) examples.push(row.id);
    for (const node of entries) {
      if (!related(node, focus, row)) continue;
      const id = node.type + ":" + node.name;
      const entry = graph.get(id) ?? { ...node, count: 0, examples: [], recommendations: 0, reviewed: 0 };
      entry.count++;
      if (entry.examples.length < 4) entry.examples.push(row.id);
      const brand = node.type === "brand" ? node.name : focus.type === "brand" ? focus.name : null;
      if (brand && row.review) {
        entry.reviewed++;
        if (row.review.recommendations.includes(brand)) entry.recommendations++;
      }
      graph.set(id, entry);
    }
  }
  const sorted = [...graph.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const neighbors = TYPES.flatMap(type => sorted.filter(n => n.type === type).slice(0, limit));
  return { focus, count, examples, neighbors, other_nodes: sorted.length - neighbors.length };
}

export async function influenceGraph(ctx: ToolCtx, args: Args) {
  const site = await getSite(ctx, args);
  const type = choice(args.type ?? "brand", TYPES);
  const name = textField(args.name ?? (type === "brand" ? site.name : undefined), "Node label", 1000, true);
  const limit = integer(args.limit ?? 5, 1, 20, "Neighbors per type");
  const { rows, next } = await observations(ctx, site, args);
  return { ...focusGraph(rows, { type, name }, limit), limited: next !== null,
    meaning: "Edge weights count answers containing both nodes. Brand attributes require an explicit review. Open the examples to check context." };
}
