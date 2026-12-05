import test from 'node:test';
import assert from 'node:assert/strict';
import {copyOwnedValue,copyOwnedValueWithBytes} from '../src/worker-actor-copy.mjs';

// The production module captures its native clone at import. Observe that
// boundary using a separate module instance initialized with a counting wrapper.
let observedClones=0;
const originalClone=globalThis.structuredClone;
let observedCopy;
try {
  globalThis.structuredClone=value=>{observedClones++;return originalClone(value);};
  ({copyOwnedValue:observedCopy}=await import('../src/worker-actor-copy.mjs?observe-clone'));
} finally {
  globalThis.structuredClone=originalClone;
}
function rejectedBeforeClone(value, pattern) {
  const before=observedClones;
  assert.throws(()=>observedCopy(value),pattern);
  assert.equal(observedClones,before,'untrusted payload must never reach captured clone');
}
test('clone observer is attached to the actual captured intrinsic',()=>{
  const before=observedClones;
  assert.deepEqual(observedCopy({ok:1}),{ok:1});
  assert.equal(observedClones,before+1);
});
test('native Errors cannot be disguised as plain records with Object.setPrototypeOf',()=>{
  for(const error of [
    new Error('sensitive'),
    new TypeError('sensitive'),
    new RangeError('sensitive'),
    new AggregateError([new Error('cause')],'sensitive'),
  ]) {
    Object.setPrototypeOf(error,Object.prototype);
    rejectedBeforeClone(error,/unsupported actor wire object type/);
  }
});
test('Error native brand cannot be hidden by a forged Symbol.toStringTag',()=>{
  const error=new Error('sensitive');
  Object.setPrototypeOf(error,Object.prototype);
  // Remove V8's lazy Error.stack accessor so the forged symbol is tested directly.
  delete error.stack;
  Object.defineProperty(error,Symbol.toStringTag,{value:'Object',configurable:true});
  rejectedBeforeClone(error,/unsupported actor wire symbol key/);
});
test('plain records cannot smuggle clone-ignored symbol-key metadata',()=>{
  rejectedBeforeClone({[Symbol.for('meta')]:new ArrayBuffer(10)},/unsupported actor wire symbol key/);
  rejectedBeforeClone(Object.assign(Object.create(null),{[Symbol.for('meta')]:1}),
    /unsupported actor wire symbol key/);
});
test('unsupported exotic host objects fail closed even after prototype changes',()=>{
  for(const value of [new URL('https://example.org'),new WeakMap(),Promise.resolve(1)]) {
    Object.setPrototypeOf(value,Object.prototype);
    // Generic JavaScript has no portable brand reader for every host exotic.
    // For these unsupported types structuredClone itself rejects: this is
    // fail-closed behavior, not a guarantee of pre-clone rejection.
    assert.throws(()=>copyOwnedValue(value),/unsupported actor wire|DataCloneError|Cannot clone/);
  }
});
test('ordinary and null-prototype records still clone, including cycles',()=>{
  const normal={key:'ok',nested:[1,2,3]};
  const record=Object.create(null);
  record.child=normal;record.self=record;
  const result=copyOwnedValue(record);
  assert.notEqual(result,record);
  assert.equal(result.self,result);
  assert.deepEqual(result.child,normal);
  assert.ok(copyOwnedValueWithBytes(result).bytes>0);
});
test('known cloneable internal slots still work under prototype changes',()=>{
  const examples=[new Date(1234),/abc/i,new Map([[1,2]]),new Set([1,2]),new ArrayBuffer(10),Object('hi')];
  for(const value of examples) {
    Object.setPrototypeOf(value,Object.prototype);
    const result=copyOwnedValue(value);
    assert.ok(result!==undefined);
  }
});

test('own Symbol.toStringTag getter is never executed during native brand validation',()=>{
  let calls=0;
  const value={payload:'ordinary'};
  Object.defineProperty(value,Symbol.toStringTag,{
    get(){calls++;return 'Object';},configurable:true
  });
  rejectedBeforeClone(value,/unsupported actor wire symbol key/);
  assert.equal(calls,0);
});

test('inherited Symbol.toStringTag cannot disguise native Error without invoking getter',()=>{
  const disguised=new Error('hidden Error data');
  Object.setPrototypeOf(disguised,Object.prototype);
  // Remove the lazy stack own-property: prior validator then cloned before reject.
  delete disguised.stack;
  const previous=Object.getOwnPropertyDescriptor(Object.prototype,Symbol.toStringTag);
  let getterCalls=0;
  const before=observedClones;
  try {
    Object.defineProperty(Object.prototype,Symbol.toStringTag,{
      configurable:true,
      get(){getterCalls++;return 'Object';}
    });
    assert.throws(
      ()=>observedCopy(disguised),
      /unsupported actor wire inherited symbol tag/
    );
    assert.equal(getterCalls,0);
    assert.equal(observedClones,before);
    assert.throws(
      ()=>observedCopy({ok:1}),
      /unsupported actor wire inherited symbol tag/
    );
    assert.equal(getterCalls,0);
    assert.equal(observedClones,before);
    const nullRecord=Object.create(null);nullRecord.ok=1;
    // structuredClone normalizes null-prototype records into ordinary ones.
    // Post-clone validation must also fail closed while global tags are polluted.
    assert.throws(
      ()=>observedCopy(nullRecord),
      /unsupported actor wire inherited symbol tag/
    );
    assert.equal(getterCalls,0);
    assert.equal(observedClones,before+1);
  } finally {
    if(previous)Object.defineProperty(Object.prototype,Symbol.toStringTag,previous);
    else delete Object.prototype[Symbol.toStringTag];
  }
});
