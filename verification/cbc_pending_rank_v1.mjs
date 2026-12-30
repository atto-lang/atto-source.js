// HOST_ONLY: bounded pending graph ranks, fixed numeric node identities.
// No source completeness, ownership or production codegen authority.
const MAX_NODES = 4096, MAX_EDGES = 32768;
const checked = new WeakSet();

export function verifyPendingGraph(input) {
  if (!Array.isArray(input) || input.length > MAX_NODES) return null;
  const n = input.length, adj = [], indegree = new Uint32Array(n);
  let edgeCount = 0;
  for (const row of input) {
    if (!Array.isArray(row) || row.length > MAX_EDGES - edgeCount) return null;
    const seen = new Set();
    for (const target of row) {
      if (!Number.isInteger(target) || target < 0 || target >= n || seen.has(target)) return null;
      seen.add(target); indegree[target]++;
    }
    edgeCount += row.length;
    adj.push(Object.freeze([...seen]));
  }
  const order = [];
  for (let i=0;i<n;i++) if (indegree[i]===0) order.push(i);
  for (let i=0;i<order.length;i++) for (const v of adj[order[i]]) if (--indegree[v]===0) order.push(v);
  if (order.length!==n) return null;
  const ranks = Array(n).fill(0);
  for (let i=n-1;i>=0;i--) {
    const u=order[i];
    for (const v of adj[u]) ranks[u]=Math.max(ranks[u],ranks[v]+1);
  }
  const graph=Object.freeze({adj:Object.freeze(adj),ranks:Object.freeze(ranks)});
  checked.add(graph);
  if (!checkRanks(graph,ranks)) throw Error('invalid generated certificate');
  return graph;
}

export function checkRanks(graph,ranks) {
  if (!checked.has(graph) || !Array.isArray(ranks) || ranks.length!==graph.adj.length) return false;
  const n=ranks.length;
  for (const rank of ranks) if (!Number.isInteger(rank) || rank<0 || rank>=n) return false;
  for (let u=0;u<n;u++) for (const v of graph.adj[u]) if (ranks[u]<=ranks[v]) return false;
  return true;
}

export function reuseRanks(old,current) {
  if (!checked.has(old) || !checked.has(current) || old.adj.length!==current.adj.length) return null;
  let checkedNewEdges=0;
  for (let u=0;u<current.adj.length;u++) for (const v of current.adj[u]) {
    if (!old.adj[u].includes(v)) {
      checkedNewEdges++;
      if (old.ranks[u]<=old.ranks[v]) return null;
    }
  }
  return Object.freeze({graph:current,ranks:old.ranks,checkedNewEdges});
}
