import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2} from '../src/program-v2.mjs';
import {compileFreestandingCore,compileOwnedCoreMath} from '../src/freestanding-core.mjs';
import {compileLinkedFreestandingCore} from '../src/freestanding-core-link.mjs';

async function execute(js,expected){
  assert.doesNotMatch(js,/\bimport\b/);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  assert.equal(guest.main(),BigInt(expected));
}
for(const id of ['std.testing_scalar','"std.testing_scalar"','"std/testing_scalar"','"std/testing_scalar.atto"','"atto.std/testing_scalar"','"atto.std/testing_scalar.atto"']){
  test('std stays hosted even if scalar or unused '+id,async()=>{
    const decl=`import fnc equal_int from ${id}; `;
    const body='pub fnc main():int{return equal_int(42,42);}';
    await execute(compileProgramV2(decl+body),0);
    assert.throws(()=>compileFreestandingCore(decl+'namespace core; '+body),/E_CORE_LAYER/);
    assert.throws(()=>compileFreestandingCore(decl+'namespace core; pub fnc main():int{return 42;}'),/E_CORE_LAYER/);
    assert.throws(()=>compileOwnedCoreMath(decl+'namespace atto.core.math; '+body),/E_CORE_LAYER/);
  });
}
const coreSource='define module core pub fnc seed():int{return 42;} end';
const linked=body=>compileLinkedFreestandingCore({coreSource,appSource:'import module core from "core";\n'+body});
test('core linker rejects residual class construction',()=>{
  assert.throws(()=>linked('define class C as pub mtd read():int{return 42;}end pub fnc main():int{return new C().read();}'),/E_CORE_LAYER/);
});
for(const unit of ['alloc/box','atto.alloc/box','std/fs','atto.std/fs','stdlib/alloc/box.atto']){
  test('no upward dependency on '+unit,()=>{
    const source=`import module x from "${unit}"; namespace core; pub fnc main():int{return 42;}`;
    assert.throws(()=>compileFreestandingCore(source),/error:/i);
  });
}
test('freestanding callable transformations remain direct scalar code',async()=>{
  const pre='namespace core; fnc sub(int a,int b):int{return a-b;}pub fnc main():int{';
  for(const body of [
    'const f=sub::partial $,8;return f(50);',
    'const f=sub::partial ::,8;return f::do 50;',
    'const p=Fnc.partial::ref;const f=p(sub,$,8);return f(50);',
    'const f=sub::curry $,$;const g=f(50);return g(8);',
  ])await execute(compileFreestandingCore(pre+body+'}'),42);
  assert.throws(()=>compileFreestandingCore(pre+'const f=sub::arity::ref;return 42;}'),/E_VIRTUAL_REFERENCE/);
});
