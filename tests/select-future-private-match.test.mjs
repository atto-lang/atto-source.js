import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableFutureI64 as Legacy} from '../src/selectable-future-i64.mjs';
import {SelectableI64Future as Current} from '../src/selectable-i64-future.mjs';

for(const F of [Current,Legacy]){
  test(F.name+' internal commitment cannot trust overridable match hook',()=>{
    const f=new F({maxWaiters:1}),other=new F({maxWaiters:1});
    const stale=f.subscribeReady(()=>{});
    assert(stale.close());
    const live=f.subscribeReady(()=>{});
    const foreign=other.subscribeReady(()=>{});
    assert(f.resolve(42n));
    let calls=0;
    f._matches=()=>{calls++;return true;};
    const cell=F===Current?f.createResultCell():{};
    for(const invalid of [foreign,stale]){
      assert.equal(f.tryCommit(invalid,cell),false);
      if(F===Current)assert.equal(f._close(invalid),false);
      else{
        const {index,id}=invalid._identity();
        assert.equal(f._close(invalid,index,id),false);
      }
      assert.equal(f.pendingWaiters,1);
    }
    assert.equal(calls,0);
    assert(f.tryCommit(live,cell));
    assert.equal(cell.value,42n);
    assert.equal(f.pendingWaiters,0);
    assert(foreign.close());
  });
}
