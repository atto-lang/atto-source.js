import assert from 'node:assert/strict';
import {verifyPendingGraph,checkRanks,reuseRanks} from './cbc_pending_rank_v1.mjs';
const graph=mask=>Array.from({length:4},(_,i)=>Array.from({length:4},(_,j)=>j).filter(j=>mask&(1<<(4*i+j))));
const rank=code=>Array.from({length:4},(_,i)=>(code>>(2*i))&3);
const popcount=x=>{let n=0;while(x){n++;x&=x-1;}return n;};
const mode=process.argv[2];
assert.ok(['--rank-trace','--reuse-trace'].includes(mode));
const dags=[];
let valid=0, candidates=0;
for(let mask=0;mask<65536;mask++){
  const g=verifyPendingGraph(graph(mask));
  if(!g){if(mode==='--rank-trace')console.log(`${mask}\tREJECT`);continue;}
  dags.push({mask,g});
  if(mode==='--rank-trace'){
    let bits='';
    for(let code=0;code<256;code++){
      const ok=checkRanks(g,rank(code));bits+=ok?'1':'0';valid+=Number(ok);candidates++;
    }
    console.log(`${mask}\t${g.ranks.join('')}\t${bits}`);
  }
}
assert.equal(dags.length,543);
if(mode==='--rank-trace')assert.deepEqual([candidates,valid],[139008,7108]);
if(mode==='--reuse-trace'){
  let pairs=0,reused=0,deletion=0,added=0;
  for(const a of dags)for(const b of dags){
    const result=reuseRanks(a.g,b.g);pairs++;
    assert.equal(result!==null,checkRanks(b.g,a.g.ranks));
    if(!(b.mask&~a.mask)){assert.ok(result);deletion++;}
    if(result){
      assert.equal(result.graph,b.g);assert.equal(result.ranks,a.g.ranks);
      assert.equal(result.checkedNewEdges,popcount(b.mask&~a.mask));
      reused++;added+=result.checkedNewEdges;
    }
    console.log(`${a.mask}\t${b.mask}\t${result?1:0}\t${result?.checkedNewEdges??-1}`);
  }
  assert.deepEqual([pairs,reused,deletion,added],[294849,21857,9449,15888]);
}
// Invalid graph and certificate controls; no output to the canonical trace.
const input=[[1],[]], g=verifyPendingGraph(input), empty=verifyPendingGraph([]);
assert.ok(g&&empty);input[0][0]=0;assert.deepEqual(g.adj,[[1],[]]);
assert.throws(()=>g.ranks[0]=0,TypeError);
assert.equal(verifyPendingGraph([[0]]),null);
assert.equal(verifyPendingGraph([[1,1],[]]),null);
assert.equal(verifyPendingGraph([[2],[]]),null);
assert.equal(verifyPendingGraph([[-1],[]]),null);
assert.equal(verifyPendingGraph(Array.from({length:4097},()=>[])),null);
assert.equal(checkRanks(g,[1,1]),false);
assert.equal(checkRanks(g,[2,0]),false);
assert.equal(checkRanks(g,[1]),false);
assert.equal(checkRanks(g,[1,NaN]),false);
assert.equal(checkRanks({adj:g.adj,ranks:g.ranks},g.ranks),false);
assert.equal(reuseRanks(g,empty),null);
assert.equal(reuseRanks(g,{adj:g.adj,ranks:g.ranks}),null);
assert.equal(reuseRanks(g,verifyPendingGraph([[],[0]])),null);
assert.equal(reuseRanks(g,verifyPendingGraph([[],[]])).checkedNewEdges,0);
