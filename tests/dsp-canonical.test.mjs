import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const root=new URL('./dsp-canonical/',import.meta.url);
async function pinned(name,sha){
 const b=await readFile(new URL(name,root));
 assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),sha);
 return new TextDecoder('utf-8',{fatal:true}).decode(b);
}
async function guest(source){
 const esm=compileProgramV2(source);
 assert.equal(esm,compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))));
 assert.equal(esm,compileProgramV2(source));
 return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
}
test('canonical DSP source exact fixture and arithmetic differential',async()=>{
 const source=await pinned('moving_average.atto','3a4c34e49784e5105dc9f712a5fd7aa3d5153da1');
 const m=await guest(source);
 assert.equal(m.vrtl_dsp_fixture(),42n);
 let cases=0;
 for(const n of [1n,2n,3n,7n,31n,255n,256n,1023n,32768n,65535n,65536n]){
  const sums=new Set([-32768n*n,-32768n*n+1n,-n-1n,-n,-1n,0n,1n,n-1n,n,n+1n,32767n*n-1n,32767n*n]);
  for(let i=0n;i<64n;i++)sums.add(-32768n*n+((i*104729n+13n)%(65535n*n+1n)));
  for(const v of sums){assert.equal(m.vrtl_dsp_average(v,n),v/n);cases++;}
  for(const v of [-32768n*n-1n,32767n*n+1n]){assert.equal(m.vrtl_dsp_average(v,n),-9223372036854775807n);cases++;}
 }
 for(const n of [-1n,0n,65537n,9223372036854775807n]){assert.equal(m.vrtl_dsp_average(0n,n),-9223372036854775807n);cases++;}
 console.log('DSP_CANONICAL_COMPILED cases='+cases);
});
test('legacy bare-assignment moving-average fixture executes with checked conditional joins',async()=>{
 const source=await pinned('legacy_moving_average.atto','db4f9b451b28dfe5bfb3383febd05d37999dc0db');
 const m=await guest(source);
 assert.equal(m.vrtl_dsp_fixture(),42n);
});
test('canonical scalar set executes branch joins on both paths',async()=>{
 const m=await guest('pub fnc choose(int x): int { let int q = 40; if x > 0 then set q <- q + 2; fi return q; }');
 assert.equal(m.choose(1n),42n);assert.equal(m.choose(0n),40n);
});
test('bare scalar assignment and const rebinding must reject',()=>{
 for(const source of ['pub fnc f(): int { let int x = 1; x = 2; return x; }','pub fnc f(): int { const int x = 1; set x <- 2; return x; }']){
  assert.throws(()=>compileProgramV2(source));
 }
});

test('scalar set root and same-target two-arm join preserve sequence',async()=>{
 const m=await guest('pub fnc choose(int x): int { let int q = 1; set q <- q + 1; if x > 0 then set q <- q * 21; else set q <- q + 38; fi return q; }');
 assert.equal(m.choose(1n),42n);assert.equal(m.choose(0n),40n);
});
test('scalar set lazy join does not evaluate an untaken overflow',async()=>{
 const m=await guest('pub fnc choose(int x): int { let int q = 42; if x > 0 then set q <- 9223372036854775807 + x; fi return q; }');
 assert.equal(m.choose(0n),42n);assert.throws(()=>m.choose(1n));
});
test('scalar set rejects absent, parameter, immutable and noninteger targets',()=>{
 for(const source of [
  'pub fnc f(): int { set x <- 1; return x; }',
  'pub fnc f(int x): int { set x <- 1; return x; }',
  'pub fnc f(): int { const int x = 1; if true then set x <- 2; fi return x; }',
  'pub fnc f(): int { let int x = 1; set x <- true; return x; }',
  'pub fnc f(): int { let int x = 1; if true then set x <- true; fi return x; }',
  'pub fnc f(): int { let int x = 1; const int y = 2; if true then set x <- 2; set y <- 3; fi return x; }',
  'pub fnc f(int y): int { let int x = 1; if true then set x <- 2; set y <- 3; fi return x; }',
  'pub fnc f(): int { let int x = 1; if true then set x <- 2; set x <- true; fi return x; }'
 ])assert.throws(()=>compileProgramV2(source),undefined,source);
});


test('scalar conditional assignments join distinct targets and preserve sequential writes',async()=>{
 const cases=await guest(`pub fnc choose(bool condition): int {
   let int x=1; let int y=2;
   if condition do set x <- 2; else set y <- 3; fi
   return x*10+y;
 }
 pub fnc repeated(): int {
   let int x=1; if true do set x <- 2; set x <- 3; fi return x;
 }
 pub fnc sequential(bool condition): int {
   let int x=1; let int y=2;
   if condition do set x <- x+1; set y <- x*2;
   else set y <- y+1; set x <- y+2; fi
   return x*10+y;
 }`);
 assert.equal(cases.choose(true),22n);assert.equal(cases.choose(false),13n);
 assert.equal(cases.repeated(),3n);
 assert.equal(cases.sequential(true),24n);assert.equal(cases.sequential(false),53n);
});

test('multi-target scalar conditional assignment evaluates only its selected arm in order',async()=>{
 const module=await guest(`pub fnc main(bool take_fault): int {
   let int x=0; let int y=0;
   if take_fault do set x <- Integer.div_trunc(1,0); set y <- 9223372036854775807+1;
   else set x <- 42; set y <- x; fi
   return y;
 }`);
 assert.equal(module.main(false),42n);
 assert.throws(()=>module.main(true),/ORES_I64_DIVISION_BY_ZERO/);
});
