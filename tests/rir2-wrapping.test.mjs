import {test} from 'node:test';
import assert from 'node:assert/strict';
import {transpile_to_worker,extract_rir1,extract_rir2} from '../src/transpile-worker.mjs';

const source=(a,b,body)=>`fnc main(): int {
  let int a = ${a}; val int b = ${b};
  ${body}
  return a;
}`;
const load=code=>import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
async function execute(src){
  const mod=await load(transpile_to_worker(src).module_source);
  const worker=await mod.create_tenant({tenant:'test',generation:1});
  return BigInt((await worker.on_message()).value);
}

test('worker and extracted kernel agree through signed wrap and recovery',async()=>{
  const values=[-(1n<<63n),-1n,0n,1n,(1n<<63n)-1n];
  for(const a of values) for(const b of values){
    const src=source(a,b,'set a <- a.wrapping_add(b); a ^^= b; set a <- a.wrapping_sub(b);');
    const artifact=extract_rir2(src);
    assert.equal(artifact.rir,'RIR2 64 02\na0001\nx0001\ns0001\n');
    assert.equal(artifact.certificate,'INV2 64 02\na0001\nx0001\ns0001\n');
    const mod=await load(artifact.module);
    const state=artifact.initial.slice();
    mod.forward(state);
    const expected=BigInt.asIntN(64,((a+b)^b)-b);
    assert.equal(await execute(src),expected);
    assert.equal(BigInt.asIntN(64,state[artifact.resultSlot]),expected);
    assert.equal(state[1],BigInt.asUintN(64,b));
    mod.inverse(state);
    assert.deepEqual(state,artifact.initial);
  }
});

test('explicit inverse order and distinct destination slots',()=>{
  const src='fnc main(): int { let int x = 0; let int y = 1; set x <- x.wrapping_sub(y); y ^^= x; return y; }';
  assert.equal(extract_rir2(src).certificate,'INV2 64 02\nx0100\na0001\n');
});

test('checked overflow still traps and information loss fails extraction',async()=>{
  const src=source(9223372036854775807n,1,'set a <- a + b;');
  await assert.rejects(execute(src),/E_GUEST_PANIC_1/);
  for(const update of ['set a <- a + b;', 'set a <- a.wrapping_sub(a);','set a <- b.wrapping_add(a);',
    'set a <- a.wrapping_add(b + b);','set a <- a.wrapping_add(true);','set b <- b.wrapping_sub(a);',
    'set a <- a.wrapping_add(b); set a <- b;','set a <- a.wrapping_mul(b);']){
    assert.throws(()=>extract_rir2(source(1,2,update)));
  }
  assert.throws(()=>extract_rir1('fnc main(): int { let a = 1; let b = 2; let c = 3; let d = 4; set a <- a.wrapping_add(b); return a; }'),{code:'E_RIR1_UNSUPPORTED'});
});
