import test from 'node:test';
import assert from 'node:assert/strict';
import {extract_rir2,transpile_to_worker} from '../src/transpile-worker.mjs';

const main=body=>'pub fnc main(): int { '+body+' return x; }';
async function execute(src){
  const artifact=transpile_to_worker(src);
  const esm=await import('data:text/javascript;base64,'+Buffer.from(artifact.module_source).toString('base64'));
  const tenant=await esm.create_tenant({tenant:'binding',generation:1});
  return (await tenant.on_message()).value;
}

test('explicit updates and fresh let slots',async()=>{
  const src=main('let int x = 42; let x: int = x + 1; let as_one = 1; set x <- x ^^ as_one;');
  assert.equal(await execute(src),'42');
  assert.throws(()=>transpile_to_worker(main('let int x = 42; x = 1;')),{code:'E_EXPLICIT_SET_REQUIRED'});
  assert.throws(()=>extract_rir2(main('let x = 42; let y = 1; x = x ^^ y;')),{code:'E_EXPLICIT_SET_REQUIRED'});
  const result=extract_rir2(main('let x = 5; let x as int = 43; int y = 1; set x <- x ^^ y;'));
  assert.equal(result.resultSlot,1);
  assert.equal(result.rir,'RIR2 64 03\nx0102\n');
  assert.deepEqual([...result.initial],[5n,43n,1n]);
});

test('val, const mut and aliases have fixed scalar roots',async()=>{
  for(const decl of ['val int x','const mut x','@mut x','@ x','int @x','const x as int','int x']){
    assert.equal(await execute(main('let y = 41; '+decl+' = y + 1;')),'42');
    assert.throws(()=>transpile_to_worker(main(decl+' = 1; set x <- 42;')),{code:'E_IMMUTABLE_ASSIGNMENT'});
    assert.throws(()=>transpile_to_worker(main(decl+' = 1; x ^^= 42;')),{code:'E_IMMUTABLE_ASSIGNMENT'});
  }
  const warnings=[];
  transpile_to_worker(main('/* val mut */\nval mut int x = 42;'),{onWarning:w=>warnings.push(w)});
  assert.deepEqual(warnings.map(w=>[w.code,w.line,w.column]),[['redundant_mut',2,5]]);
});

test('scalar arrows preserve the copy source and reject self-assignment',async()=>{
  assert.equal(await execute(main('let x = 43; val y = 1; set x <- x ^^ y;')),'42');
  assert.equal(await execute(main('let x = 0; let y = 21; set x <- y; set x <- x + y;')),'42');
  assert.equal(await execute(main('let x <- 21; let x <- x; set x <- x + 21;')),'42');
  assert.throws(()=>transpile_to_worker(main('val x = 1; set x <- 2;')),{code:'E_IMMUTABLE_ASSIGNMENT'});
  assert.throws(()=>transpile_to_worker(main('let x = 1; set x = 2;')),{code:'E_EXPLICIT_SET_REQUIRED'});
  assert.throws(()=>transpile_to_worker(main('let x = 1; set x <- (x);')),{code:'E_SELF_MOVE'});
  assert.throws(()=>extract_rir2(main('let x = 1; val y = 2; set x = x ^^ y;')),{code:'E_EXPLICIT_SET_REQUIRED'});
});
