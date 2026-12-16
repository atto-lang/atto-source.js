import test from 'node:test';
import assert from 'node:assert/strict';
import {SelectableI64Channel as C} from '../src/selectable-i64-channel.mjs';
import {createRequiredOperationScope as scope} from '../src/required-operation-scope-v1.mjs';
import {startRequiredI64Read as read,startRequiredI64Write as write} from '../src/required-i64-operation-v1.mjs';
import {startRequiredI64Pump as pump} from '../src/required-i64-pump-v1.mjs';

test('sealed root admits only descendants of active same-scope parent; waits for children',async()=>{
  const s=scope(3),c=new C(1),p=s.admit();const drained=s.seal();
  assert.throws(()=>read(s,c,'value'),/E_SCOPE_CLOSED/);
  const r=read(s,c,'value',p),w=write(s,c,42n,'join',p);
  assert.equal(s.pending,3);assert.equal(p.settle('ok'),true);assert.equal(p.retire(),true);
  assert.throws(()=>read(s,c,'value',p),/E_SCOPE_CLOSED/);
  assert.equal(s.drained,false);
  assert.deepEqual(await r.completion,{kind:'ok',value:42n});assert.deepEqual(await w.completion,{kind:'ok'});
  assert.equal(r.retired,true);assert.equal(w.retired,true);assert.equal((await drained).failures,0);
  assert.equal(s.drained,true);
});
test('foreign and fabricated parent cannot grant admission, even in open scope',async()=>{
  const s=scope(),other=scope(),c=new C(1),p=other.admit();
  let invoked=0;const fake={admitChild(){invoked++;return p;}};
  for(const parent of [p,fake,null,1])assert.throws(()=>read(s,c,'value',parent),/E_SCOPE_PARENT/);
  assert.equal(invoked,0);assert.equal(s.pending,0);assert.equal(other.pending,1);
  p.settle('ok');p.retire();await other.seal();await s.seal();
});
test('descendant pump survives parent retirement and delivers after root seal',async()=>{
  const s=scope(2),a=new C(1),b=new C(1),p=s.admit();a.tryWrite(42n);a.close();const drained=s.seal();
  const op=pump(s,a,b,1,'join',p);p.settle('ok');p.retire();assert.equal(s.drained,false);
  assert.deepEqual(await op.completion,{kind:'ok'});assert.equal(op.retired,true);assert.equal(b.tryRead().value,42n);
  assert.equal((await drained).failures,0);assert.equal(s.drained,true);
});
test('cancel and quota deny child admission without changing accounting',async()=>{
  const s=scope(2),a=new C(1),b=new C(1),p=s.admit();const r=read(s,a,'value',p);
  assert.throws(()=>pump(s,a,b,1,'join',p),/E_OPERATION_QUOTA/);assert.equal(s.pending,2);
  assert.equal(s.requestCancel(),true);assert.throws(()=>write(s,b,42n,'join',p),/E_SCOPE_CLOSED/);
  assert.deepEqual(await r.completion,{kind:'cancelled'});assert.equal(s.pending,1);
  p.settle('cancelled');p.retire();assert.equal((await s.seal()).failures,0);
});
