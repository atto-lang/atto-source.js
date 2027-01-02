import test from 'node:test';
import assert from 'node:assert/strict';
import {compile_durable_counter_image as compile} from '../src/durable-counter-image.mjs';
const source = `define durable actor Counter as
 state { let int count = 0; let int limit = 1000; }
 receive(ActorMail<int> mail) -> void {
   self.handle_state(critical-write |s| -> { s.count = s.count + mail.value; });
 }
end`;
const load = c => import('data:text/javascript;base64,'+Buffer.from(c.module_source).toString('base64'));
test('compiled state, preserved fields and old schema rejection',async()=>{
  const a=compile(source.replace('let int limit = 1000;', '')), b=compile(source);
  const v1=await load(a), v2=await load(b);
  assert.notEqual(a.schema_id,b.schema_id);
  assert.deepEqual(b.fields,['count','limit']);
  assert.equal(v2.atto_durable_state_v1,undefined);
  const old=v1.apply_counter(v1.atto_initial_state_v1(),100n);
  assert.throws(()=>v2.apply_counter(old,1n));
  const next=v2.atto_encode_state_v1(...v1.atto_decode_state_v1(old),1000n);
  assert.deepEqual(v2.atto_decode_state_v1(v2.apply_counter(next,100n)),[200n,1000n]);
  assert.deepEqual(v2.atto_decode_state_v1(next),[100n,1000n]);
  assert.throws(()=>v2.apply_counter(next,-1n));
  next[20]^=1;
  assert.throws(()=>v2.apply_counter(next,1n));
});
test('closed source and effect checks',()=>{
  for(const [from,to] of [['+','-'],['mail.value','self.limit'],['mail.value','s.limit'],['1000','foo()'],
    ['1000','1001'],['limit','count'],['end','end end'],['durable','persistent'],
    ['receive','/*comment*/ receive'],['count = 0','count = 1'],['state { let int count = 0; let int limit = 1000; }','state count: int = 0; state limit: int = 1000;']])
    assert.throws(()=>compile(source.replace(from,to)));
});

test('guarded two-field image preserves the ABI and rejects mixed declarations',()=>{
  const guarded=source.replace('count = 0','count: 0').replace('limit = 1000','limit: 1000')
    .replace(') -> void','): void using state.write').replace('s.count = s.count +','set s.count +=');
  assert.deepEqual(compile(guarded),compile(source));
  assert.throws(()=>compile(guarded.replace('limit:','limit =')));
  assert.throws(()=>compile(guarded.replace('using state.write','')));
});
