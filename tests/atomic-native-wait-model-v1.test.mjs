import test from 'node:test';
import assert from 'node:assert/strict';
import {CheckedAtomicI64Cell as Cell} from '../src/checked-atomic-i64-cell-v1.mjs';

// Independent bounded oracle for the native adapter's JS-delivery semantics.
// A notify claims the native registration, not necessarily the logical result.
// No wall-clock expiry is used: all pending registrations are explicitly retired.
test('native wait slot refines bounded logical and physical retirement model', {timeout:30000}, async()=>{
  const alphabet=['wait','mismatch','zero','notify','cancel0','cancel1','retire'];
  let histories=0, transitions=0;
  async function verify(trace){
    const cell=new Cell(new SharedArrayBuffer(8)), slot=cell.create_wait_slot(2);
    const handles=[], expected=[];
    let active=null, signalled=false;
    try {
      for(const op of trace){
        if(op==='wait'||op==='mismatch'||op==='zero'){
          const args=op==='mismatch'?[1n,60000]:op==='zero'?[0n,0]:[0n,60000];
          if(active!==null)assert.throws(()=>slot.wait_async(...args),/physically retired/);
          else if(handles.length===2)assert.throws(()=>slot.wait_async(...args),/exhausted/);
          else {
            const id=handles.length, h=slot.wait_async(...args);
            assert.equal(h.generation,id+1);handles.push(h);
            expected.push(op==='mismatch'?'mismatch':op==='zero'?'timeout':null);
            if(op==='wait'){active=id;signalled=false;}
          }
        }else if(op==='notify'){
          const count=active!==null&&!signalled?1:0;
          assert.equal(cell.notify_all(),count);
          if(count)signalled=true;
        }else if(op.startsWith('cancel')){
          const id=Number(op.slice(-1));
          if(handles[id]){
            const win=id===active&&expected[id]===null;
            assert.equal(handles[id].cancel(),win);
            if(win)expected[id]='cancelled';
          }
        }else if(op==='retire'&&active!==null&&signalled){
          const id=active;
          if(expected[id]===null)expected[id]='notified';
          await handles[id].retired;
          active=null;signalled=false;
          assert.equal(handles[id].cancel(),false);
        }
        transitions++;
      }
    }finally{
      if(active!==null){
        assert.equal(cell.notify_all(),signalled?0:1);
        if(expected[active]===null)expected[active]='notified';
        await handles[active].retired;
      }
    }
    assert.deepEqual(await Promise.all(handles.map(h=>h.outcome)),expected,trace.join(','));
    await Promise.all(handles.map(h=>h.retired));
    assert.equal(cell.notify_all(),0);
    assert(handles.every(h=>!h.cancel()));
    histories++;
  }
  async function walk(trace,depth){
    if(!depth){await verify(trace);return;}
    for(const op of alphabet)await walk([...trace,op],depth-1);
  }
  // wait,notify,cancel,retire sequences intentionally have no intermediate
  // microtask checkpoint until the explicit retirement operation.
  await walk([],4);
  await verify(['wait','cancel0','notify','retire','wait','cancel0','notify','retire','wait']);
  assert.equal(histories,2402);
  assert.equal(transitions,9613);
  console.log(`PASS ${histories} native wait histories; ${transitions} transitions`);
});
