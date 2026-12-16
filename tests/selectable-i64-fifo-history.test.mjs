import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel} from '../src/selectable-i64-channel.mjs';

// Single-isolate synchronous API; false write intentionally merges full and closed.
// Independent logical queue, not a copy of the ring implementation.
test('exhaustive immediate FIFO histories',()=>{
  let histories=0,steps=0,closedWrites=0,fullWrites=0,values=0;
  const payloads=[0n,1n,-(1n<<63n),(1n<<63n)-1n];
  for(const capacity of [1,2,3])for(let seed=0;seed<4;seed++)
    for(let code=0;code<6**5;code++){
      const channel=new SelectableI64Channel(capacity,{maxWaiters:4});
      const queue=[];
      let closed=false;
      const count=seed===0?0:seed===1?1:capacity;
      for(let i=0;i<count;i++){const value=10n+BigInt(i);assert.equal(channel.tryWrite(value),true);queue.push(value);}
      if(seed===3){assert.equal(channel.close(),true);closed=true;}
      let encoded=code;
      for(let i=0;i<5;i++){
        const op=encoded%6;encoded=Math.floor(encoded/6);
        if(op<4){
          const expected=!closed&&queue.length<capacity;
          assert.equal(channel.tryWrite(payloads[op]),expected);
          if(expected)queue.push(payloads[op]);else if(closed)closedWrites++;else fullWrites++;
        }else if(op===4){
          const expected=queue.length?{ok:true,eof:false,value:queue.shift()}:{ok:false,eof:closed,value:0n};
          assert.deepEqual(channel.tryRead(),expected);
          if(expected.ok)values++;
        }else{assert.equal(channel.close(),!closed);closed=true;}
        assert.equal(channel.size,queue.length);
        assert.equal(channel.closed,closed);
        assert.equal(channel.pendingReaders,0);assert.equal(channel.pendingWriters,0);
        steps++;
      }
      channel.close();
      for(const value of queue)assert.deepEqual(channel.tryRead(),{ok:true,eof:false,value});
      assert.deepEqual(channel.tryRead(),{ok:false,eof:true,value:0n});
      assert.equal(channel.size,0);
      histories++;
    }
  assert.equal(histories,93312);assert.equal(steps,466560);
  assert.ok(closedWrites>0&&fullWrites>0&&values>0);
  console.log('JS_FIFO_HISTORY_PASS',JSON.stringify({histories,steps,closedWrites,fullWrites,values}));
});

test('reentrant readiness observes committed state and closes without losing accepted payload',()=>{
  const channel=new SelectableI64Channel(2,{maxWaiters:2});
  let calls=0;
  const sub=channel.subscribeReadable(s=>{
    calls++;
    assert.equal(channel.size,1);
    assert.equal(s.close(),true);
    assert.equal(channel.close(),true);
    assert.equal(channel.tryWrite(9n),false);
  });
  assert.equal(channel.tryWrite(7n),true);
  assert.equal(calls,1);assert.equal(sub.active,false);
  assert.equal(channel.notificationFailure,null);
  assert.deepEqual(channel.tryRead(),{ok:true,eof:false,value:7n});
  assert.deepEqual(channel.tryRead(),{ok:false,eof:true,value:0n});
});
