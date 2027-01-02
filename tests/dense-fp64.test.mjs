import assert from 'node:assert/strict';
import test from 'node:test';
import {compileDenseFP64 as compile} from '../src/dense-fp64.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';

const main=body=>'pub fnc main(): int { '+body+' }';
async function load(src,budget) {
  const generated=compile(src);
  assert.doesNotMatch(generated,/\beval\(|\bFunction\(|WebAssembly|\bimport\b/);
  const module=await import('data:text/javascript,'+encodeURIComponent(generated));
  return module.instantiate(budget).exports;
}
async function failure(source,budget,status) {
  const guest=await load(source,budget);
  for(let i=0;i<2;i++){
    assert.throws(guest.main,new RegExp('E_PANIC:'+status+'$'));
    assert.equal(guest.panic_code.value,status);
  }
}

test('typed offsets, checked arithmetic, no index truncation',async()=>{
  for (const i of ['-1','1','4294967296','-9223372036854775808','9223372036854775807']) {
    await failure(main('val a = [1.5]; if a['+i+'] eq 1.5 do return 1; fi return 0;'),32,10);
    await failure(main('val a = [1.5]; a['+i+'] = 0.0; return 0;'),32,10);
  }
  for (const expr of ['9223372036854775807 + 1','-9223372036854775808 - 1',
      '9223372036854775807 * 2','-(-9223372036854775808)'])
    await failure(main('return '+expr+';'),0,1);
  const guest=await load(main('val a = [9007199254740993]; return a[0];'),32);
  assert.equal(guest.main(),9007199254740993n);
});

test('exact byte budget, growth, relocation, isolation, lazy guards',async()=>{
  const input=main(`
    val a=[2.0]; val b=[3.0];
    a.add(4.0);
    if false && a[-1] eq 2.0 do return 7; fi
    if b[0] neq 3.0 || a[0] neq 2.0 do return 8; fi
    if a[1] eq 4.0 || b[1] eq 0.0 do return 42; fi
    return 9;
  `);
  const guest=await load(input,80);
  for(let i=0;i<20;i++)assert.equal(guest.main(),42n);
  await failure(input,79,3);
  // The Rust and native drivers reserve four cells on the first add.
  const first=main('val a = new Array<float>(); a.add(1.5); return a.size;');
  assert.equal((await load(first,56)).main(),1n);
  await failure(first,55,3);
  const growth=main('val a = new Array<float>(); for (let int i=0; i<6; set i <- i+1) { a.add(1.5); } return a.size;');
  assert.equal((await load(growth,88)).main(),6n);
  await failure(growth,87,3);
  await failure(main('val a = [1.5]; return a.size;'),31,3);
  const empty=main('val Array<float> a=[]; return a.size;');
  assert.equal((await load(empty,24)).main(),0n);
  await failure(empty,23,3);
});

test('loan lifetime spans following arguments and nested calls',async()=>{
  const helpers=`
    fnc both(Array<int> a, Array<int> b): int { return a[0]+b[0]; }
    fnc read_one(Array<int> a): int { return a[0]; }
    fnc change(mut Array<int> a, int v): void { a[0]=v; }
    fnc change_last(int v, mut Array<int> a): void { a[0]=v; }
  `;
  for (const arg of ['a[0]','read_one(a)','a.size'])
    assert.throws(()=>compile(helpers+main('val a=[1]; change(borrow! a,'+arg+'); return 0;')),/E_BORROW/);
  const ok=helpers+main('val a=[20]; change_last(a[0]+1,borrow! a); return both(a,a);');
  assert.equal((await load(ok)).main(),42n);
  assert.throws(()=>compileProgramV2(ok),/OWNERSHIP_BANG_BACKEND_UNSUPPORTED/);
  for(const body of ['a.add(1);','a[0]=1;'])
    assert.throws(()=>compile('fnc unused(Array<int> a): void { '+body+' }'+main('return 1;')),/E_BORROW/);
  assert.throws(()=>compile('fnc escape(mut Array<int> a): Array<int> { return a; }'+main('return 1;')),/E_BORROW/);
  assert.throws(()=>compile(helpers+main('val a=[1]; change(mut a,2); return 1;')),/E_CALLSITE_MUT_REQUIRES_BORROW/);
  assert.throws(()=>compile(helpers+main('val a=[1]; change(borrow!a,2); return 1;')),/E_BANG_KEYWORD_WHITESPACE/);
});

test('local binding aliases, moves and invalid profiles',async()=>{
  for(const syntax of ['val','const mut','@ mut','val mut']){
    const warnings=[];
    const src=main(syntax+' a=[1]; a[0]=42; return a[0];');
    compile(src,w=>warnings.push(w));
    assert.equal(warnings.length,Number(syntax==='val mut'));
    assert.equal((await load(src)).main(),42n);
    assert.throws(()=>compile(main(syntax+' x=1; set x <- 2; return x;')),/E_REBIND/);
  }
  assert.throws(()=>compile(main('const a=[1]; a[0]=0; return 42;')),/E_BORROW/);
  assert.throws(()=>compile(main('let a=[1]; let b=a; return a.size;')),/E_MOVED/);
  assert.throws(()=>compile(main('val Array<int> a=[1.0]; return 42;')),/E_TYPE/);
  assert.throws(()=>compile(main('return main();')),/recursive/);
  assert.throws(()=>compile('import module bad from std.arena; '+main('return 0;')),/unknown/);
  assert.throws(()=>compile(main('rt fail 2; return 1;')),/E_REMOVED_RT_FAIL/);
});

test('allocation placement with signed limits and invalid alignment',async()=>{
  for(const [used,capacity,size,align,want] of [
    [1,16,8,8,16],[1,15,8,8,1],[3,16,1,3,3],[0,12,3,0,0],[-1,16,1,1,-1],
    [7,8,0,8,8],[0,16,-1,1,0],[2,1,0,1,2],
    [9223372036854775807n,9223372036854775807n,0,8,9223372036854775807n]
  ]){
    const src='import module mem from alloc.arena; '+main('return mem.advance('+[used,capacity,size,align]+');');
    assert.equal((await load(src,0)).main(),BigInt(want));
  }
});
