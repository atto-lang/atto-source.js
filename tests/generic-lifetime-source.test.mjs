import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2, ProgramCompileError} from '../src/program-v2.mjs';

test('explicit generic lifetime signatures fail closed with precise source diagnostics',()=>{
  for(const [decl,code] of [
    ['fnc id<T, lt! a>(Borrow<T, lt=a> x): Borrow<T, lt=a> { return x; }','E_LIFETIME_GUEST_UNSUPPORTED'],
    ['fnc id<T, lifetime! a>(Borrow<T, lt=a> x) -> Borrow<T, lt=a> { return x; }','E_LIFETIME_GUEST_UNSUPPORTED'],
    ['fnc id<T, lt! a, lt! b>(Borrow<T, lt=a> x, Borrow<T, lt=b> y): Borrow<T, lt=a> { return y; }','E_LIFETIME'],
    ['fnc id<T, lt! a>(Borrow<T, lt=a> x): Borrow<T, lt=static> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! a, lt! a>(Borrow<T, lt=a> x): Borrow<T, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! a>(Borrow<T, lt=b> x): Borrow<T, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt!a>(Borrow<T, lt=a> x): Borrow<T, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt ! a>(Borrow<T, lt=a> x): Borrow<T, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! a>(Borrow<T, lt=a> x): Borrow<T, lt=a> { return missing; }','E_LIFETIME'],
    ['fnc id<T, U, lt! a>(Borrow<T, lt=a> x): Borrow<U, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! a>(Borrow<T, lt=a> x, Borrow<T, lt=a> y): Borrow<T, lt=a> { return y; }','E_LIFETIME_GUEST_UNSUPPORTED'],
    ['fnc id<T, lt! a, lt! b>(Borrow<T, lt=a> x, Borrow<T, lt=b> y): Borrow<T, lt=b> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! a>(Borrow<T, lt=a> x, Borrow<T, lt=a> x): Borrow<T, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! a>(Borrow<U, lt=a> x): Borrow<T, lt=a> { return x; }','E_LIFETIME'],
    ['fnc id<T, lt! static>(Borrow<T, lt=static> x): Borrow<T, lt=static> { return x; }','E_LIFETIME'],
    ['fnc id<T, '+Array.from({length:65},(_,i)=>'lt! r'+i).join(', ')+ '>(Borrow<T, lt=r0> x): Borrow<T, lt=r0> { return x; }','E_SOURCE_LIMIT']
  ]){
    const source=decl+' pub fnc main(): int { return 42; }';
    assert.throws(()=>compileProgramV2(source),e=>e instanceof ProgramCompileError && e.code===code,source);
  }
});
test('opaque comment and existing scalar specialization control',async()=>{
  const output=compileProgramV2('/* fnc id<T, lt! a> */ fnc id<T>(T x): T { return x; } pub fnc main(): int { return id<int>(42); }');
  const guest=await import('data:text/javascript;base64,'+Buffer.from(output).toString('base64'));
  assert.equal(guest.main(),42n);
});

test('selector signatures check all possible return origins, not selected branch',()=>{
  const cases=[
    ['fnc choose<T, lt! a>(bool flag, Borrow<T, lt=a> x, Borrow<T, lt=a> y): Borrow<T, lt=a> { if flag { return x; } return y; }','E_LIFETIME_GUEST_UNSUPPORTED'],
    ['fnc choose<T, lt! a, lt! b>(bool flag, Borrow<T, lt=a> x, Borrow<T, lt=b> y): Borrow<T, lt=a> { if flag { return x; } return y; }','E_LIFETIME'],
    ['fnc choose<T, lt! a, lt! b>(bool flag, Borrow<T, lt=a> x, Borrow<T, lt=b> y): Borrow<T, lt=a> { if flag { return y; } return x; }','E_LIFETIME'],
    ['fnc choose<T, lt! a>(bool flag, Borrow<T, lt=a> x): Borrow<T, lt=a> { if flag { return x; } return x; }','E_LIFETIME_GUEST_UNSUPPORTED'],
    ['fnc choose<T, lt! a>(bool x, Borrow<T, lt=a> x): Borrow<T, lt=a> { if x { return x; } return x; }','E_LIFETIME']
  ];
  for(const [decl,code] of cases){
    assert.throws(()=>compileProgramV2(decl+' pub fnc main(): int { return 42; }'),e=>e.code===code||String(e.message).includes(code+':'),decl);
  }
});
