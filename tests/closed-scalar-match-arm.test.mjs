import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const load=async source=>{
 const ir=compileToProgramIRV2(source);
 const roundtrip=validateProgramIRV2(JSON.parse(JSON.stringify(ir)));
 assert.deepEqual(roundtrip,ir);
 const esm=compileProgramIRV2(roundtrip);
 assert.equal(esm,compileProgramV2(source));
 return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
};
const choose=`fnc choose(bool outer,bool inner): int {
 val int result = match outer over
 on true -> {
   val int nested = match inner over
     on true -> { val int local = 4; return local; }
     on false -> { return 7; }
   end;
   val after: int = nested * 10;
   return after + 2;
 }
 on false -> { return 3; }
 end;
 return result + 100;
}`;
test('nested arm completion returns to its nearest value join',async()=>{
 for(const [args,expected] of [['true,true',142n],['true,false',172n],['false,true',103n],['false,false',103n]]){
  const ns=await load(choose+' pub fnc main(): int { return choose('+args+'); }');
  assert.equal(ns.main(),expected);
 }
});
test('sibling local scopes and skipped dynamic checked overflow',async()=>{
 const ns=await load(`fnc fail(int x): int { return x+1; }
 pub fnc main(): int {
 val int a = match false over on true -> { val int local = fail(9223372036854775807); return local; } on false -> { val int local = 40; return local; } end;
 val int b = match true over on true -> { val int local = 2; return local; } on false -> { return 7; } end;
 return a+b;
 }`);
 assert.equal(ns.main(),42n);
});
test('closed arm negative controls reject before ESM',()=>{
 const wrap=body=>'pub fnc main(): int { val int x = match true over on true -> { '+body+' } on false -> { return 3; } end; return x; }';
 const cases=[
 [wrap('val int local = 1; return false;'),/boolean value cannot be used as non-bool|expected int|int type|type mismatch/i],
 [wrap('val int local = false; return local;'),/boolean value cannot be used as non-bool|expected int|int type|type mismatch/i],
 [wrap('val int local = 1; local;'),/return/],
 [wrap('return 1; return 2;'),/expected/],
 [wrap('let int local = 1; return local;'),/expected|unsupported/],
 [wrap('val int local = 1; val int local = 2; return local;'),/DUPLICATE|SHADOW/],
 ['pub fnc main(): int { val int x = match true over on true -> { val int secret = 4; return secret; } on false -> { return 7; } end; return secret; }',/unresolved identifier secret/],
 ['pub fnc main(): int { return match true over on true -> { return 42; } end; }',/exhaustive/]
 ];
 const failures=[];
 for(const [source,diagnostic] of cases){
  try{assert.throws(()=>compileProgramV2(source),diagnostic,source);}
  catch(e){failures.push(e);}
 }
 assert.equal(failures.length,0,failures.map(e=>e.stack).join('\n'));
});

test('fixed const and implicit int match locals preserve lexical and lazy evaluation',async()=>{
 const wrap=(left,right,flag)=>'pub fnc main(): int { val int result = match '+flag+' over on true -> { '+left+' } on false -> { '+right+' } end; return result; }';
 for(const [left,right,flag,expected] of [
  ['val int local=7; return local;','const int local=9; return local;','true',7n],
  ['val int local=7; return local;','const int local=9; return local;','false',9n],
  ['int local=40; return local+2;','return 0;','true',42n],
  ['const local: int=40; return local+2;','return 0;','true',42n],
  ['const int local=42; return local;','const int local=9223372036854775807+1; return local;','true',42n]
 ]) assert.equal((await load(wrap(left,right,flag))).main(),expected);
 for(const [body,diagnostic] of [
  ['const int local=false; return local;',/boolean value cannot be used as non-bool|expected int|int type|type mismatch/i],
  ['const int local=1; val int local=2; return local;',/DUPLICATE|SHADOW/],
  ['const local=7; return local;',/expected/],
  ['const bool local=true; return local;',/expected/],
  ['let int local=7; return local;',/expected|unsupported/]
 ]) assert.throws(()=>compileProgramV2(wrap(body,'return 0;','true')),diagnostic,body);
});
