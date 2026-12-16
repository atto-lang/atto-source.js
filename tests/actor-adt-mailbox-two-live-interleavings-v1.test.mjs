import test from 'node:test';
import assert from 'node:assert/strict';
import {Mailbox} from '../src/actor-adt-mailbox-v1.mjs';
import {encode} from '../src/actor-adt-data-wire-v1.mjs';

// All order-preserving interleavings of two independent eight-operation
// lifecycle scripts. Serialized host only, not concurrent shared memory.
const snap=(reserved,queued,bytes,closed=false)=>({reserved,queued,bytes,closed});
const initial=snap(1,1,26);
const terminal=snap(0,0,0,true);
const drain=[
 ['foreign',initial],['commit',snap(0,2,26)],['reserve',snap(1,2,33)],
 ['close',snap(0,2,26,true)],['first',snap(0,1,11,true)],
 ['second',terminal],['stale',terminal],['abort_empty',terminal],
];
const discard=[
 ['foreign',initial],['reserve',snap(2,1,33)],['commit',snap(1,2,33)],
 ['abort_two',terminal],['drained',terminal],['close',terminal],
 ['stale',terminal],['abort_empty',terminal],
];
function make(i){
 const m=new Mailbox(3,33);
 const first={kind:'ok',value:BigInt(i+1)},second={kind:'err',value:'p'+i};
 const a=m.reserve(encode(first)),b=m.reserve(encode(second));
 m.commit(a);
 assert.deepEqual(m.stats(),initial);
 return {m,b,first,second,c:null};
}
function apply(x,y,op){
 const {m}=x;
 switch(op){
 case 'foreign': assert.throws(()=>m.commit(y.b),/ticket/);break;
 case 'commit': m.commit(x.b);break;
 case 'reserve': x.c=m.reserve(encode({kind:'none'}));break;
 case 'close': m.close();break;
 case 'first': assert.deepEqual(m.poll(),{kind:'message',value:x.first});break;
 case 'second': assert.deepEqual(m.poll(),{kind:'message',value:x.second});break;
 case 'abort_two': assert.equal(m.abort(),2);break;
 case 'drained': assert.deepEqual(m.poll(),{kind:'closed_drained'});break;
 case 'stale': assert.throws(()=>m.rollback(x.c),/ticket/);break;
 case 'abort_empty': assert.equal(m.abort(),0);break;
 default: throw new Error('unknown test action');
 }
}
function* schedules(a=8,b=8,prefix=[]){
 if(a===0&&b===0){yield prefix.slice();return;}
 if(a){prefix.push(0);yield* schedules(a-1,b,prefix);prefix.pop();}
 if(b){prefix.push(1);yield* schedules(a,b-1,prefix);prefix.pop();}
}
test('two live mailboxes preserve peer accounting through every scripted interleaving',()=>{
 let histories=0,steps=0,peerLiveClose=0,peerLiveAbort=0,foreignLive=0;
 for(const profiles of [[drain,discard],[discard,drain]])for(const order of schedules()){
  const boxes=[make(0),make(1)],pos=[0,0];
  for(const i of order){
   const j=1-i,x=boxes[i],y=boxes[j];
   const [op,expected]=profiles[i][pos[i]++];
   const before=y.m.stats();
   if(before.reserved+before.queued>0){
    if(op==='close')peerLiveClose++;
    if(op==='abort_two')peerLiveAbort++;
   }
   if(op==='foreign'&&pos[j]===0)foreignLive++;
   apply(x,y,op);
   assert.deepEqual(x.m.stats(),expected);
   assert.deepEqual(y.m.stats(),before,'operation changed peer accounting');
   steps++;
  }
  for(const {m} of boxes){
   assert.deepEqual(m.stats(),terminal);
   assert.deepEqual(m.poll(),{kind:'closed_drained'});
  }
  histories++;
 }
 assert.equal(histories,25740);assert.equal(steps,411840);
 assert(peerLiveClose>0&&peerLiveAbort>0&&foreignLive>0);
 console.log('TWO_LIVE_MAILBOX_PASS|histories='+histories+'|steps='+steps+'|peerLiveClose='+peerLiveClose+'|peerLiveAbort='+peerLiveAbort+'|foreignLive='+foreignLive+'|guest=no');
});
