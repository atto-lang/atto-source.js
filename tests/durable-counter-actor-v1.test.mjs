import test from 'node:test';
import assert from 'node:assert/strict';
import {compile_durable_counter_actor_v1,transpile_to_worker} from '../src/transpile-worker.mjs';

const source=`define durable actor Counter as
    state { let int count = 0; }
    receive(ActorMail<int> mail) -> void {
        self.handle_state(critical-write |s| -> { s.count = s.count + mail.value; });
    }
end
`;
async function guest(text=source) {
  const c=compile_durable_counter_actor_v1(text);
  assert.equal(c.guest_abi,'atto.js.durable.counter.v1');
  assert.equal(c.trusted,undefined);
  return {c,m:await import('data:text/javascript;base64,'+Buffer.from(c.module_source).toString('base64'))};
}
function fnv(data) {
  let h=0xcbf29ce484222325n;
  for(const b of data)h=BigInt.asUintN(64,(h^BigInt(b))*0x100000001b3n);
  return h;
}
function sized(b) {
  const len=Buffer.alloc(4);len.writeUInt32LE(b.length);
  return Buffer.concat([len,b]);
}
function verify(m,field) {
  const d=Buffer.from(m.atto_durable_state_v1());let i=0;
  assert.equal(d[i++],1);
  function take() {
    let len=0,shift=0,b;
    do{assert.ok(i<d.length&&shift<=28);b=d[i++];len+=(b&127)*2**shift;shift+=7;}while(b&128);
    assert.ok(len<=d.length-i);
    const out=d.subarray(i,i+len);i+=len;return out;
  }
  const actor=take(),name=take();
  assert.equal(actor.toString(),'Counter');assert.equal(name.toString(),field);
  assert.equal(d[i++],1);
  const snapshot=take();assert.equal(i,d.length);
  assert.equal(snapshot.length,36);
  assert.equal(snapshot.subarray(0,8).toString(),'ATTOST01');
  assert.equal(snapshot[8],1);
  assert.equal(snapshot.readBigUInt64LE(9),fnv(Buffer.concat([
    Buffer.from('atto.actor.state.schema.v1'),Buffer.from([0]),sized(actor),sized(name),Buffer.from([1])
  ])));
  assert.equal(snapshot.readUInt16LE(17),1);assert.equal(snapshot[19],1);
  assert.equal(snapshot.readBigInt64LE(20),0n);
  assert.equal(snapshot.readBigUInt64LE(28),fnv(snapshot.subarray(0,28)));
  return d;
}
test('actual emitted ESM executes the same bounded durable transition as Rust',async()=>{
  const {m}=await guest();
  assert.deepEqual(Object.keys(m).sort(),['atto_durable_state_v1','atto_durable_transition_v1']);
  const t=m.atto_durable_transition_v1;
  for(const [state,op,delta,result] of [
    [0n,1n,42n,42n],[42n,1n,5n,47n],[47n,2n,0n,47n],
    [999999999n,1n,1n,1000000000n],[1000000000n,1n,1n,-1n],
    [0n,1n,-1n,-1n],[-1n,1n,1n,-1n],[0n,3n,1n,-1n],
    [0n,2n,1n,-1n],[0n,1n,0n,-1n],[0n,1n,1000000001n,-1n]
  ])assert.equal(t(state,op,delta),result);
  assert.throws(()=>t(0,1n,1n),/E_DURABLE_COUNTER_ACTOR_ABI/);
});
test('generated schema bytes are deterministic and bind the field, not the parameter',async()=>{
  const first=await guest(),repeat=await guest();
  assert.equal(first.c.module_source,repeat.c.module_source);
  const d=verify(first.m,'count');
  const renamed=await guest(source.replaceAll('count','balance').replaceAll('mail','event'));
  assert.notDeepEqual(verify(renamed.m,'balance'),d);
  const mail=await guest(source.replaceAll('mail','event'));
  assert.deepEqual(verify(mail.m,'count'),d);
  const copy=first.m.atto_durable_state_v1();copy.fill(0);
  assert.deepEqual(verify(first.m,'count'),d);
});
test('unsupported durable syntax rejects with no guest and normal worker cannot admit it',()=>{
  for(const invalid of [
    source.replace('durable actor','actor'),
    source.replace('durable actor','persistent actor'),
    source.replace('= 0;','= 1;'),
    source.replace('state {','pub state {'),
    source.replace('state { let int count = 0; }','let int count = 0;'),source.replace('state { let int count = 0; }','state count: int = 0;'),
    source.replace('s.count + mail.value','s.count - mail.value'),
    source.replace('mail.value','9'),
    source.replace('ActorMail<int>','ActorMail<bool>'),
    source.replace('s.count =','s.unknown ='),
    source.replace('receive(','pub receive('),
    source.replace('+ mail.value;','+ mail.value; s.count = 0;'),
    source.replace('critical-write','critical-read'),source.replaceAll('s.count','mail.count'),
    source.replace('|s|','|mail|'),source.replace('|s|','|other|'),
    source+'\npub fnc main()->int {return 0;}',
    source.replaceAll('count','self')
  ])assert.throws(()=>compile_durable_counter_actor_v1(invalid),/E_DURABLE_COUNTER_ACTOR_ABI/);
  // Every actor reaches its state through handle_state, durable ones included.
  const guarded='self.handle_state(critical-write |s| -> { s.count = s.count + mail.value; });';
  assert.ok(source.includes(guarded));
  for(const direct of ['self.count = self.count + mail.value;',guarded+' self.count = 0;',guarded.replace('= s.count','= self.count')])
    assert.throws(()=>compile_durable_counter_actor_v1(source.replace(guarded,direct)),/E_SEALED/);
  assert.deepEqual(compile_durable_counter_actor_v1(source.replace('self.handle_state','handle_state').replaceAll('s.count','state_.count').replace('|s|','|state_|')),compile_durable_counter_actor_v1(source));
  assert.throws(()=>transpile_to_worker(source));
  assert.throws(()=>compile_durable_counter_actor_v1(source+'//\u0000'),/E_RAW_SOURCE_CONTROL/);
});

test('durable Counter identifiers obey the reserved-word floor before schema emission',async()=>{
  for(const name of ['if','while','select','match','throw','raise','panic','return',
    'break','continue','class','type','unsafe','shared','spawn','trap','defer','null']){
    for(const original of ['count','mail'])
      assert.throws(()=>compile_durable_counter_actor_v1(source.replaceAll(original,name)),
        /E_DURABLE_COUNTER_ACTOR_ABI/,name+' in '+original);
  }
  // Do not narrow this backend to the native literal-name whitelist.
  const renamed=await guest(source.replaceAll('count','total').replaceAll('mail','message'));
  verify(renamed.m,'total');
  assert.equal(renamed.m.atto_durable_transition_v1(11n,1n,37n),48n);
  const caseSensitive=await guest(source.replaceAll('count','While'));
  verify(caseSensitive.m,'While');
  assert.equal(caseSensitive.m.atto_durable_transition_v1(0n,1n,42n),42n);
});

test('guarded state block has the same Counter ABI and requires an explicit write',()=>{
  const compile=compile_durable_counter_actor_v1;
  const canonical=`define durable actor Counter as
  state {
    let int count: 0;
  }
  receive(ActorMail<int> mail): void using state.write {
    self.handle_state(critical-write |s| -> { set s.count += mail.value; });
  }
end`;
  const expanded=canonical.replace('+=','<- s.count +');
  for(const text of [canonical,expanded])assert.equal(compile(text).module_source,compile(source).module_source);
  for(const bad of [
    canonical.replace(' using state.write',''),canonical.replace('state.write','state.read'),
    canonical.replace('): void',') -> void'),canonical.replace('set ', ''),
    canonical.replace('+=','+ ='),expanded.replace('<-','< -'),
    canonical.replace('critical-write','critical-read'),canonical.replace('s.count','self.count'),
    expanded.replace('s.count +','s.balance +'),canonical.replace('+=','= s.count +'),
  ])assert.throws(()=>compile(bad));
});
