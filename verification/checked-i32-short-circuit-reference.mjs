// Host-only abstract effect reference, not emitted Atto guest execution.
import assert from 'node:assert/strict';
const statuses = [0, 1, 2]; // false, true, trap
const labels = ['A', 'B', 'C', 'D'];
function evaluate(node, trace) {
  if (node.kind === 'leaf') { trace.push(node.label); return node.status; }
  const left = evaluate(node.left, trace);
  if (left === 2 || (node.kind === 'and' ? left === 0 : left === 1)) return left;
  return evaluate(node.right, trace);
}
const trap = Symbol('modeled trap');
function native(node, trace) {
  if (node.kind === 'leaf') {
    trace.push(node.label);
    if (node.status === 2) throw trap;
    return node.status === 1;
  }
  return node.kind === 'and' ? native(node.left,trace) && native(node.right,trace)
    : native(node.left,trace) || native(node.right,trace);
}
function nativeOutcome(node) {
  const trace=[];
  try { return {status:Number(native(node,trace)),trace}; }
  catch (e) { if (e !== trap) throw e; return {status:2,trace}; }
}
// Independent table of result and whether the RHS is selected.
const table = {and: [[0,0],[null,1],[2,0]], or: [[null,1],[1,0],[2,0]]};
function oracle(node) {
  if (node.kind === 'leaf') return {status:node.status, trace:[node.label]};
  const l = oracle(node.left), [fixed, take] = table[node.kind][l.status];
  if (!take) return {status:fixed, trace:l.trace};
  const r = oracle(node.right);
  return {status:r.status, trace:[...l.trace,...r.trace]};
}
function trees(leaves) {
  if (leaves.length === 1) return leaves;
  const result = [];
  for (let split = 1; split < leaves.length; split++)
    for (const l of trees(leaves.slice(0,split)))
      for (const r of trees(leaves.slice(split)))
        for (const kind of ['and','or']) result.push({kind,left:l,right:r});
  return result;
}
let cases=0, traps=0, skipped=0, eagerDetected=0, omittedDetected=0;
for (const a of statuses) for (const b of statuses)
  for (const c of statuses) for (const d of statuses) {
    const leaves = [a,b,c,d].map((status,i)=>({kind:'leaf',label:labels[i],status}));
    for (const tree of trees(leaves)) {
      const trace = [], status = evaluate(tree,trace), expected = oracle(tree);
      assert.deepEqual({status,trace},expected);
      assert.deepEqual(nativeOutcome(tree),expected);
      assert.equal(new Set(trace).size,trace.length);
      assert.deepEqual(trace,[...trace].sort());
      cases++; traps += Number(status===2); skipped += labels.length-trace.length;
      // Deliberately defective eager traversal and root-RHS omission controls.
      if (trace.length !== labels.length) eagerDetected++;
      const omittedTrace=[], omittedStatus=evaluate(tree.left,omittedTrace);
      if (omittedStatus!==status || omittedTrace.join()!==trace.join()) omittedDetected++;
    }
  }
assert.equal(cases,3240);
assert.ok(traps>0 && skipped>0 && eagerDetected>0 && omittedDetected>0);
console.log(`SHORT_CIRCUIT_REFERENCE_PASS cases=${cases} traps=${traps} skipped=${skipped} eager_detected=${eagerDetected} omitted_detected=${omittedDetected}`);
