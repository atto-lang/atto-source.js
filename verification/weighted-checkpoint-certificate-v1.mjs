// Standalone weighted checkpoint reference; not integrated into guest lowering.
import assert from 'node:assert/strict';
const MAX=(1n<<64n)-1n;
function certify(blocks,budget){
 const n=blocks.length;if(n<1||n>4096||typeof budget!=='bigint'||budget<1n||budget>MAX)return null;
 const degree=Array(n).fill(0),rank=Array(n).fill(0n),ready=[];let edges=0;
 for(const b of blocks){if(typeof b.cost!=='bigint'||b.cost<1n||b.cost>budget||typeof b.cut!=='boolean')return null;
  for(const w of b.next){if(!Number.isInteger(w)||w<0||w>=n||++edges>65536)return null;if(!b.cut)degree[w]++;}}
 for(let v=0;v<n;v++)if(!degree[v])ready.push(v);
 for(let i=0;i<ready.length;i++){const v=ready[i],b=blocks[v];if(b.cost>budget-rank[v])return null;const end=rank[v]+b.cost;
  if(!b.cut)for(const w of b.next){if(rank[w]<end)rank[w]=end;if(--degree[w]===0)ready.push(w);}}
 return ready.length===n?rank:null;
}
function oracle(bs,budget){function visit(v,spent,seen){if(seen.has(v))return false;const b=bs[v],end=spent+b.cost;if(end>budget)return false;if(b.cut)return true;return b.next.every(w=>visit(w,end,new Set([...seen,v])));}return bs.every((_,v)=>visit(v,0n,new Set()));}
const b=(cost,cut,...next)=>({cost:BigInt(cost),cut,next});
let cases=0,accepted=0;
for(let g=0;g<512;g++)for(let mask=0;mask<8;mask++)for(let cost=0;cost<8;cost++){
 const bs=Array.from({length:3},(_,v)=>b(1+((cost>>v)&1),!!(mask&(1<<v)),...[0,1,2].filter(w=>g&(1<<(3*v+w)))));
 for(let budget=1n;budget<=6n;budget++){const rank=certify(bs,budget);assert.equal(rank!==null,oracle(bs,budget));cases++;if(rank){accepted++;for(let v=0;v<3;v++){const end=rank[v]+bs[v].cost;assert(end<=budget);if(!bs[v].cut)for(const w of bs[v].next)assert(rank[w]>=end);}}}}
assert.equal(cases,196608);
assert.equal(certify([b(1,false,0)],6n),null);
assert.deepEqual(certify([b(1,true,0)],1n),[0n]);
assert.equal(certify([b(2,false,1),b(2,true)],3n),null);
assert.deepEqual(certify([b(2,false,1,1),b(2,true)],4n),[0n,2n]);
assert.equal(certify([b(1,true,1)],3n),null);
assert.equal(certify([b(0,true)],3n),null);
assert.equal(certify([b(1,false)],0n),null);
assert.equal(certify([b(1,false,1),b(1,false,1)],6n),null);
assert.equal(certify([b(MAX,false,1),b(1,true)],MAX),null);
assert.equal(certify([b(1,true,-1)],3n),null);
assert.equal(certify([b(1,true,0.5)],3n),null);
assert.equal(certify(Array.from({length:4097},()=>b(1,true)),1n),null);
assert.equal(certify([b(1,true,...Array(65537).fill(0))],1n),null);
console.log(`WEIGHTED_CERTIFICATE_PASS cases=${cases} accepted=${accepted} rejected=${cases-accepted} controls=13`);

function verifyRank(bs,budget,rank){
 if(!Array.isArray(bs)||!Array.isArray(rank)||bs.length!==rank.length||bs.length<1||bs.length>4096||typeof budget!=='bigint'||budget<1n||budget>MAX)return false;
 let edges=0;
 for(let v=0;v<bs.length;v++){
  const b=bs[v],rv=rank[v];
  if(!b||typeof rv!=='bigint'||rv<0n||rv>budget||typeof b.cost!=='bigint'||b.cost<1n||b.cost>budget-rv||typeof b.cut!=='boolean'||!Array.isArray(b.next))return false;
  const end=rv+b.cost;
  for(const w of b.next)if(!Number.isSafeInteger(w)||w<0||w>=bs.length||++edges>65536||(!b.cut&&(typeof rank[w]!=='bigint'||rank[w]<end)))return false;
 }
 return true;
}
function rankOracle(bs,budget,rank){
 function visit(v,spent,seen){
  if(seen&(1<<v)||spent>rank[v])return false;
  const x=bs[v],end=spent+x.cost;
  return end<=budget&&(x.cut||x.next.every(w=>visit(w,end,seen|(1<<v))));
 }
 return bs.every((_,v)=>visit(v,rank[v],0));
}
function rankCensus(){
 let cases=0,accepted=0,graphs=0;
 for(let g=0;g<512;g++)for(let mask=0;mask<8;mask++)for(let cost=0;cost<8;cost++){
  const bs=Array.from({length:3},(_,v)=>b(1+((cost>>v)&1),!!(mask&(1<<v)),...[0,1,2].filter(w=>g&(1<<(3*v+w)))));
  for(let budget=1n;budget<=3n;budget++){
   let exists=false;
   for(let a=0n;a<=budget;a++)for(let b=0n;b<=budget;b++)for(let c=0n;c<=budget;c++){
    const rank=[a,b,c],expected=rankOracle(bs,budget,rank);
    assert.equal(verifyRank(bs,budget,rank),expected);cases++;if(expected){accepted++;exists=true;}
   }
   const generated=certify(bs,budget);assert.equal(generated!==null,exists);
   if(generated)assert(verifyRank(bs,budget,generated));graphs++;
  }
 }
 const sample=[b(1,false,1),b(1,true)];
 assert(verifyRank(sample,4n,[1n,3n]));
 for(const rank of [[0n,0n],[0n],[-1n,1n],[0n,4n],[MAX,1n],[0n,NaN],[0n,1.5],new Array(2)])assert(!verifyRank(sample,4n,rank));
 assert(!verifyRank([b(1,true,-1)],4n,[0n]));
 assert(!verifyRank([b(1,true,0.5)],4n,[0n]));
 assert(!verifyRank([b(1,true,1)],4n,[0n]));
 assert(!verifyRank([b(0,true)],4n,[0n]));
 assert(!verifyRank([b(1,false,0)],4n,[0n]));
 assert(!verifyRank([b(MAX,false,1),b(1,true)],MAX,[0n,MAX]));
 assert(verifyRank([b(1,true)],MAX,[MAX-1n]));
 assert(!verifyRank(Array.from({length:4097},()=>b(1,true)),1n,Array(4097).fill(0n)));
 assert(!verifyRank([b(1,true,...Array(65537).fill(0))],1n,[0n]));
 assert.equal(cases,3244032);assert.equal(graphs,98304);
 console.log('RANK_VERIFIER_PASS cases='+cases+' accepted='+accepted+' rejected='+(cases-accepted)+' graphs='+graphs);
}
rankCensus();
