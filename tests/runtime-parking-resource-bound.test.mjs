// Host inference only. No guest scheduling or wall-clock guarantee.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inferParking} from '../src/runtime-parking-effects.mjs';

function instrument(source, mutation='none'){
  let s=source.replaceAll('export ','');
  function once(a,b){assert.equal(s.split(a).length,2,'instrumentation anchor: '+a);s=s.replace(a,b);}
  once('  for(let pos=0;pos<work.length;pos++){','  const visits=new Uint32Array(n);let scans=0;\n  for(let pos=0;pos<work.length;pos++){');
  once('const callee=work[pos];queued[callee]=0;','const callee=work[pos];queued[callee]=0; if(++visits[callee]>4)throw Error("visit bound");');
  once('for(const caller of reverse[callee]){','for(const caller of reverse[callee]){if(++scans>4*edges)throw Error("scan bound");');
  once('return rows;','return {rows,visits,scans};');
  if(mutation==='duplicate')once('reverse[target].push(i);','reverse[target].push(i,i,i,i,i);');
  return Function(s+';return inferParking;')();
}
function verify(actual,measured){
 let graphs=0,roots=0,maxVisits=0,maxScans=0,totalScans=0;
 function check(nodes){
   const a=actual(nodes),m=measured(nodes),incoming=new Uint32Array(nodes.length);
   assert.equal(a.length,nodes.length);assert.equal(m.rows.length,nodes.length);assert.equal(m.visits.length,nodes.length);
   let edges=0;
   for(const node of nodes)for(const e of node.calls)if(e!==null){incoming[e]++;edges++;}
   let predicted=0;
   for(let i=0;i<nodes.length;i++){
     const seen=new Set([i]),q=[i];let bits=0;
     for(let h=0;h<q.length;h++){
       const node=nodes[q[h]];bits|=node.direct;
       for(const e of node.calls)if(e===null)bits|=4;else if(!seen.has(e)){seen.add(e);q.push(e);}
     }
     assert.equal(a[i],bits);assert.equal(m.rows[i],bits);
     assert.ok(m.visits[i]>=1&&m.visits[i]<=4);
     predicted+=incoming[i]*m.visits[i];maxVisits=Math.max(maxVisits,m.visits[i]);roots++;
   }
   assert.equal(m.scans,predicted);assert.ok(m.scans<=4*edges);
   graphs++;maxScans=Math.max(maxScans,m.scans);totalScans+=m.scans;
 }
 for(let g=0;g<512;g++){
   const calls=Array.from({length:3},(_,i)=>[0,1,2].filter(j=>g&(1<<(3*i+j))));
   for(let l=0;l<64;l++)for(let mask=0;mask<8;mask++)
     check(calls.map((c,i)=>({direct:(l>>(2*i))&3,calls:mask&(1<<i)?[...c,null]:c})));
 }
 for(let shape=0;shape<3;shape++)check(Array.from({length:1024},(_,i)=>({
   direct:i%257===0?1<<(i%3):0,
   calls:Array.from({length:16},(_,j)=>shape===0?(i+1)%1024:shape===1?1023:j===15&&i%7===0?null:(i+j*67+1)%1024)
 })));
 return {graphs,roots,maxVisits,maxScans,totalScans};
}
test('mixed direct and unresolved effects: actual worklist resource refinement',()=>{
 const source=readFileSync(new URL('../src/runtime-parking-effects.mjs',import.meta.url),'utf8');
 const result=verify(inferParking,instrument(source));
 assert.equal(result.graphs,262147);assert.equal(result.roots,789504);
 assert.equal(result.maxVisits,4);assert.ok(result.maxScans>65000&&result.maxScans<=65536);
 assert.throws(()=>instrument(source,'duplicate')([{direct:0,calls:[0]}]),/scan bound/);
 console.log('JS_PARKING_MIXED_RESOURCE_PASS '+JSON.stringify(result));
});
