import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileCheckedI32GuardedV1 as compile} from '../src/checked-i32-guarded-v1.mjs';
const raw=await readFile(new URL('./fixtures/checked-i32-guarded-guest-v1.json',import.meta.url));
const fixture=JSON.parse(raw);
const git=createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex');
assert.equal(git,'feb5b7b3ddeb226af4a96005c87be33821390470');
const load=async(src,staticAdmission)=> (await import('data:text/javascript,'+encodeURIComponent(compile(src,{staticAdmission})))).main;
test('actual generated ESM exact shared runtime and static profiles',async()=>{
  let values=0,traps=0,denials=0;
  assert.equal(fixture.positive.length,10);assert.equal(fixture.negative.length,8);
  for(const c of fixture.positive)for(const mode of [false,true]){
    const f=await load(c.source,mode);
    for(let i=0;i<fixture.vectors.length;i++){assert.equal(f(BigInt(fixture.vectors[i])),BigInt(c.expected[i]),c.id);values++;}
  }
  for(const c of fixture.negative){
    const f=await load(c.source,false);assert.throws(()=>f(BigInt(c.overflowWitness)),/E_I32_OVERFLOW/,c.id);traps++;
    assert.throws(()=>compile(c.source,{staticAdmission:true}),/E_CHECKED_I32_UNPROVEN/,c.id);denials++;
  }
  assert.deepEqual([values,traps,denials],[180,8,8]);
  console.log('JS_GUARDED_I32_PASS values=180 traps=8 static_denials=8');
});
test('width boundaries, exact multiply, eager locals, short circuit and source denial',async()=>{
  const mul=await load('pub fnc main(i32 x): i32 { return x * x; }',false);
  assert.equal(mul(46340n),2147395600n);assert.throws(()=>mul(46341n),/E_I32_OVERFLOW/);
  assert.throws(()=>mul(2147483647n),/E_I32_OVERFLOW/);assert.throws(()=>mul(1),/E_I32_TYPE/);
  assert.throws(()=>mul(2147483648n),/E_I32_OVERFLOW/);
  const eager='pub fnc main(i32 x): i32 { const i32 a = x + 1; return x; }';
  assert.throws(()=>compile(eager,{staticAdmission:true}),/E_CHECKED_I32_UNPROVEN/);
  assert.throws(() => compile('pub fnc main(i32 x): i32 { return -2147483649; }'),/E_CHECKED_I32_SOURCE/);
  for(const s of [
    'pub fnc main(int x): i32 { return x; }',
    'pub fnc main(i32 x): i32 { return missing; }',
    'pub fnc main(i32 x): i32 { const i32 x = 1; return x; }',
    'pub fnc main(i32 x): i32 { const i32 z = z; return z; }',
    'pub fnc main(i32 x): i32 { return f(x); }',
    'pub fnc main(i32 x): i32 { return '+ '('.repeat(33)+'x'+')'.repeat(33)+'; }',
    'pub fnc main(i32 x): i32 { return '+ 'x+'.repeat(260)+'x; }',
    'pub fnc main(i32 x): i32 { return x; } junk',
  ])for(const mode of [true,false])assert.throws(()=>compile(s,{staticAdmission:mode}),/E_CHECKED_I32_SOURCE/);
});
