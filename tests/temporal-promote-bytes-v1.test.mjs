import test from 'node:test';
import assert from 'node:assert/strict';
import {TemporalControlRef32Table as Heap, make_promotion_source, promotion_source_bytes} from '../src/temporal-control-ref32-v1.mjs';
test('transactional byte promotion preserves source on denials and consumes once',()=>{
  for(let v=0;v<64;v++){
    const h=new Heap(2,32,2), input=new Uint8Array(16).fill(v), source=make_promotion_source(input);
    input.fill(v^255);
    const snapshot=promotion_source_bytes(source);snapshot.fill(0);
    const a=h.promote_bytes(source);
    assert.throws(()=>promotion_source_bytes(source),/E_TEMPORAL_SOURCE/);
    assert.throws(()=>h.promote_bytes(source),/E_TEMPORAL_SOURCE/);
    const peer=h.allocate(16), denied=make_promotion_source(new Uint8Array(16).fill(v^255));
    assert.throws(()=>h.promote_bytes(denied),/E_TEMPORAL_BUDGET/);
    assert.deepEqual(promotion_source_bytes(denied),new Uint8Array(16).fill(v^255));
    h.with_loan(a,'read',r=>{
      for(let j=0;j<16;j++)assert.equal(r.read(j),v);
      h.destroy(peer);
      const b=h.promote_bytes(denied);
      assert.throws(()=>promotion_source_bytes(denied),/E_TEMPORAL_SOURCE/);
      h.with_loan(b,'read',x=>assert.equal(x.read(15),v^255));
      h.stop();assert.equal(r.read(15),v);
      const closed=make_promotion_source(new Uint8Array([v]));
      assert.throws(()=>h.promote_bytes(closed),/E_TEMPORAL_CLOSED/);
      assert.deepEqual(promotion_source_bytes(closed),new Uint8Array([v]));
    });
    assert.deepEqual(h.stats(),{phase:'retired',slots:0,draining:0,bytes:0,loans:0});
  }
  console.log('TEMPORAL_PROMOTE_BYTES_PASS success_retry=64 budget_denials=64 closed_denials=64');
});
test('slot exhaustion, foreign token, zero size, snapshot isolation',()=>{
  const h=new Heap(1,32,1,1), a=h.allocate(1), source=make_promotion_source(new Uint8Array([42]));
  const before=h.stats();
  assert.throws(()=>h.promote_bytes(source),/E_CONTROL_REF32_FULL/);
  assert.deepEqual(h.stats(),before);
  assert.throws(()=>h.promote_bytes({}),/E_TEMPORAL_SOURCE/);
  assert.throws(()=>make_promotion_source(new Uint8Array(0)),/E_TEMPORAL_SOURCE/);
  assert.throws(()=>make_promotion_source([42]),/E_TEMPORAL_SOURCE/);
  h.destroy(a);
  assert.throws(()=>h.promote_bytes(source),/E_CONTROL_REF32_FULL/);
  assert.deepEqual(promotion_source_bytes(source),new Uint8Array([42]));
  const other=new Heap(1,32,1);
  const b=other.promote_bytes(source);
  assert.equal(other.with_loan(b,'read',r=>r.read(0)),42);
  assert.throws(()=>h.promote_bytes(source),/E_TEMPORAL_SOURCE/);
  other.stop();h.stop();
});

// Test-only fault after the destination copy but before ticket publication.
// This exercises source preservation, not recoverable engine OOM or scrubbing
// of abandoned temporary buffers. Restore the intrinsic before inspecting state.
test('post-copy fault preserves opaque source and clean retry identity',()=>{
  let cases=0,failures=0;
  const original=Uint8Array.prototype.set;
  const marker=new Error('injected post-copy failure');
  for(let v=0;v<64;v++){
    const h=new Heap(2,32,2,3), control=new Heap(2,32,2,3);
    const a=h.allocate(4), ca=control.allocate(4);
    h.with_loan(a,'write',w=>w.write(0,91));
    control.with_loan(ca,'write',w=>w.write(0,91));
    const pin=h.acquire(a,'read'), before=h.stats();
    const bytes=new Uint8Array(8).fill(v), source=make_promotion_source(bytes);
    const cleanSource=make_promotion_source(bytes);
    for(let i=0;i<2;i++){
      let injected=false;
      Uint8Array.prototype.set=function(...args){
        original.apply(this,args);injected=true;throw marker;
      };
      try{assert.throws(()=>h.promote_bytes(source),e=>e===marker);}
      finally{Uint8Array.prototype.set=original;}
      assert.equal(injected,true);failures++;
      assert.deepEqual(h.stats(),before);
      assert.deepEqual(promotion_source_bytes(source),bytes);
      assert.equal(h.read(pin,0),91);
    }
    const b=h.promote_bytes(source), cb=control.promote_bytes(cleanSource);
    assert.equal(b.word,cb.word);
    assert.throws(()=>promotion_source_bytes(source),/E_TEMPORAL_SOURCE/);
    h.with_loan(b,'read',r=>{for(let i=0;i<8;i++)assert.equal(r.read(i),v);});
    h.stop();assert.equal(h.read(pin,0),91);h.release(pin);control.stop();
    assert.deepEqual(h.stats(),{phase:'retired',slots:0,draining:0,bytes:0,loans:0});cases++;
  }
  assert.equal(cases,64);assert.equal(failures,128);
  console.log('TEMPORAL_PROMOTION_POST_COPY_PASS cases='+cases+' failures='+failures);
});
test('shared and detached backing cannot become opaque source',()=>{
  assert.throws(()=>make_promotion_source(new Uint8Array(new SharedArrayBuffer(4))),/E_TEMPORAL_SOURCE/);
  const bytes=new Uint8Array([42]);structuredClone(bytes.buffer,{transfer:[bytes.buffer]});
  assert.throws(()=>make_promotion_source(bytes),/E_TEMPORAL_SOURCE/);
});
