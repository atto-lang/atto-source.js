import assert from 'node:assert/strict';
import {createPublicationGate} from './publication.mjs';
let traces=0,steps=0;
for(const capacity of [1,2,3])for(let trace=0;trace<8**6;trace++){
 const g=createPublicationGate(capacity), q=[], old=[];let phase=0,next=0,x=trace;
 for(let i=0;i<6;i++){
  const op=x%8;x=Math.floor(x/8);const token=old[0], index=q.findIndex(e=>e.token===token);
  if(op===0){const t=g.issue();if(!phase&&q.length<capacity){assert.equal(t.id,next++);old.push(t);q.push({token:t,ready:false});}else assert.equal(t,null);}
  else if(op===1){const ok=!phase&&index>=0&&!q[index].ready;assert.equal(g.stage(token,42),ok);if(ok){q[index].ready=true;q[index].value=42;}}
  else if(op===2){const ok=!phase&&index>=0&&q[index].ready;assert.deepEqual(g.take(token),ok?{id:token.id,value:q[index].value}:null);if(ok)q.splice(index,1);}
  else if(op===3){const t=old.at(-1),j=q.findIndex(e=>e.token===t),ok=!phase&&j>=0&&!q[j].ready;assert.equal(g.stage(t,-7),ok);if(ok){q[j].ready=true;q[j].value=-7;}}
  else {const target=op-4;if(phase===3&&target!==3)assert.equal(g.transition(target),null);else{phase=target;assert.deepEqual(g.transition(target),phase?q.splice(0).map(e=>e.token.id):[]);}}
  assert.equal(g.pending(),q.length);steps++;
 }
 traces++;
}
const g=createPublicationGate(1),other=createPublicationGate(1);const a=g.issue(),b=other.issue();
assert.equal(g.stage(b,1),false);assert.equal(g.stage(a,NaN),false);assert.equal(g.stage(a,42),true);assert.equal(g.stage(a,3),false);assert.equal(g.issue(),null);
assert.deepEqual(g.transition(2),[0]);assert.deepEqual(g.transition(0),[]);assert.equal(g.take(a),null);assert.equal(g.stage(a,1),false);
const c=g.issue();assert.equal(g.stage(c,2),true);assert.deepEqual(g.take(c),{id:1,value:2});assert.equal(g.take(c),null);
console.log('PUBLICATION_PASS',traces,steps);
