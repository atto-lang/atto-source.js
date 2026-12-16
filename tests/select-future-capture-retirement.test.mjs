import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {SelectableFutureI64 as Legacy} from '../src/selectable-future-i64.mjs';
import {SelectableI64Future as Current} from '../src/selectable-i64-future.mjs';
import {fileURLToPath} from 'node:url';

function retain(F,late){
  const f=new F({maxWaiters:1});
  if(late)assert(f.resolve(42n));
  const target={value:17};
  const weak=new WeakRef(target);
  let calls=0;
  const ticket=f.subscribeReady(()=>{assert.equal(target.value,17);calls++;});
  if(!late)assert(f.resolve(42n));
  assert.equal(calls,1);
  return {f,ticket,weak};
}
async function collected(weak){
  for(let i=0;i<64;i++){
    await new Promise(resolve=>setImmediate(resolve));
    global.gc();
    if(weak.deref()===undefined)return true;
  }
  return false;
}
if(process.env.ATTO_CAPTURE_CHILD==='1'){
  for(const F of [Current,Legacy]){
    for(const late of [false,true]){
      const {f,ticket,weak}=retain(F,late);
      assert(ticket.active);
      assert(await collected(weak),'terminal receipt pins callback capture');
      assert(ticket.active);
      const cell=F===Current?f.createResultCell():{};
      assert(f.tryCommit(ticket,cell));
      assert.equal(cell.value,42n);assert(!ticket.active);
    }
  }
  console.log('TERMINAL_CAPTURE_RETIREMENT_PASS histories=4');
}else{
  test('actual GC observes terminal capture release while ticket stays live',()=>{
    const child=spawnSync(process.execPath,['--expose-gc',fileURLToPath(import.meta.url)],{
      env:{...process.env,ATTO_CAPTURE_CHILD:'1'},encoding:'utf8',timeout:30000});
    assert.equal(child.status,0,child.stderr);
    assert.match(child.stdout,/TERMINAL_CAPTURE_RETIREMENT_PASS histories=4/);
  });
}
