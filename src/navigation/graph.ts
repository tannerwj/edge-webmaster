export interface Network {
  edges: number[][];
  incoming: number[][];
  depth: number[];
  predecessor: number[];
  gate: number[];
  dependents: number[];
}

const blank = (size: number) => Array<number>(size).fill(-1);

function forward(edges: number[][], root: number) {
  const depth = blank(edges.length);
  const predecessor = blank(edges.length);
  const queue = [root];
  depth[root] = 0;
  for (const page of queue) {
    for (const to of edges[page]!) {
      if (depth[to] !== -1) continue;
      depth[to] = depth[page]! + 1;
      predecessor[to] = page;
      queue.push(to);
    }
  }
  return { depth,predecessor };
}

function traversal(edges: number[][], root: number) {
  const order: number[] = [];
  const path = [root];
  const cursor = blank(edges.length);
  cursor[root] = 0;
  while (path.length) {
    const page = path.at(-1)!;
    const index = cursor[page]!;
    const next = edges[page]![index];
    if (next === undefined) {
      order.push(path.pop()!);
      continue;
    }
    cursor[page] = index+1;
    if (cursor[next] !== -1) continue;
    cursor[next] = 0;
    path.push(next);
  }
  return order.reverse();
}

function common(a: number, b: number, rank: number[], parent: number[]) {
  while (a !== b) {
    if (rank[a]! > rank[b]!) a = parent[a]!;
    else b = parent[b]!;
  }
  return a;
}

// Immediate dominators in reverse postorder identify pages required by every recorded route.
function dependencies(incoming: number[][], order: number[], root: number) {
  const parent = blank(incoming.length);
  const rank = blank(incoming.length);
  parent[root] = root;
  order.forEach((v,i) => { rank[v] = i; });
  const rest = order.slice(1);
  let changed = true;
  while (changed) {
    changed = false;
    for (const page of rest) {
      let shared = -1;
      for (const prev of incoming[page]!) {
        if (parent[prev] === -1) continue;
        shared = shared < 0 ? prev : common(shared,prev,rank,parent);
        if (shared === root) break;
      }
      if (shared === parent[page]) continue;
      parent[page] = shared;
      changed = true;
    }
  }
  const dependents = Array<number>(parent.length).fill(0);
  for (const page of rest.reverse()) {
    const gate = parent[page]!;
    if (gate !== root) dependents[gate] = dependents[gate]! + 1 + dependents[page]!;
    else parent[page] = -1;
  }
  parent[root] = -1;
  return { gate:parent, dependents };
}

export function analyze(edges: number[][], root: number): Network {
  const incoming = edges.map(() => [] as number[]);
  edges.forEach((links,source) => links.forEach(to => incoming[to]!.push(source)));
  return { edges, incoming, ...forward(edges,root), ...dependencies(incoming,traversal(edges,root),root) };
}

export function shortest(network: Network, index: number) {
  const route: number[] = [];
  if (network.depth[index] === -1) return route;
  for (let i=index; i>=0; i=network.predecessor[i]!) route.push(i);
  return route.reverse();
}
