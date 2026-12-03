import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
const opts={stdout:true};
const load=async source=>{
 const ir=compileToProgramIRV2(source,opts);
 const roundtrip=validateProgramIRV2(JSON.parse(JSON.stringify(ir)),false,true);
 assert.deepEqual(roundtrip,ir);
 const esm=compileProgramIRV2(roundtrip,opts);
 assert.equal(esm,compileProgramV2(source,opts));
 return import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
};
const choose=`fnc choose(bool outer,bool inner): int {
 val int result = match outer over
 on true -> {
   defer stdio.stdout.write("O");
   val int nested = match inner over
     on true -> { defer stdio.stdout.write("I"); return 4; }
     on false -> { defer stdio.stdout.write("F"); return 7; }
   end;
   stdio.stdout.write("J");
   defer process.stdout.write("D");
   return nested * 10 + 2;
 }
 on false -> { return 3; }
 end;
 stdio.stdout.write("K");
 return result;
}`;
test('actual nested ESM cleanup and selected branches',async()=>{
 for(const [args,expected,trace] of [
 ['true,true',42n,'IJDOK'],
 ['true,false',72n,'FJDOK'],
 ['false,true',3n,'K']
 ]){
  const ns=await load(choose+' pub fnc main(): int { return choose('+args+'); }');
  let output='';
  assert.equal(ns.main(s=>{output+=s;}),expected);
  assert.equal(output,trace);
 }
});
test('LIFO scope and independent calls',async()=>{
 const ns=await load(`pub fnc main(): int {
 val int x = match true over on true -> {
   defer stdio.stdout.write("A");
   defer stdio.stdout.write("B");
   val int y = match true over on true -> { defer stdio.stdout.write("C"); return 40; } on false -> 0 end;
   defer stdio.stdout.write("D");
   return y+2;
 } on false -> 0 end;
 stdio.stdout.write("K"); return x;
 }`);
 for(let i=0;i<2;i++){
  let trace='';assert.equal(ns.main(s=>{trace+=s;}),42n);assert.equal(trace,'CDBAK');
 }
});
test('ordinary throw unwinds only registered cleanup, not later actions',async()=>{
 const ns=await load(`fnc fail(): int { throw new Error("failure"); }
 fnc work(): int {
 val int x = match true over on true -> {
   defer stdio.stdout.write("A");
   val int y = match true over on true -> { defer stdio.stdout.write("B"); return fail(); } on false -> 0 end;
   defer stdio.stdout.write("X");
   return y;
 } on false -> 0 end;
 return x;
 }
 pub fnc main(): int {
 try { return work(); } catch (Error e) { stdio.stdout.write("C"); return 42; }
 }`);
 let trace='';assert.equal(ns.main(s=>{trace+=s;}),42n);assert.equal(trace,'BAC');
});
test('source, serialized IR and runtime require explicit stdout authority',async()=>{
 const source=choose+' pub fnc main(): int { return choose(true,true); }';
 assert.throws(()=>compileProgramV2(source),/E_STDOUT_PROFILE/);
 assert.throws(()=>compileProgramV2(source,{stdout:1}),/E_STDOUT_PROFILE/);
 const ir=compileToProgramIRV2(source,opts);
 assert.throws(()=>compileProgramIRV2(ir),/E_STDOUT_PROFILE/);
 const ns=await load(source);
 assert.throws(()=>ns.main(),/explicit stdout capability/);
 assert.throws(()=>ns.main(()=>true),/stdout capability failed/);
});
test('protected branch-local declaration remains explicitly unsupported',()=>{
 assert.throws(()=>compileProgramV2('pub fnc main(): int { try { val int x = 1; return x; } catch (Error e) { return 2; } }',opts),/LOCAL_BRANCH_SCOPE_UNSUPPORTED/);
});
test('unsupported cleanup and excessive registrations reject before emission',()=>{
 const wrap=body=>'pub fnc main(): int { val int x = match true over on true -> { '+body+' } on false -> { return 3; } end; return x; }';
 const cases=[
 [wrap('defer { return 42; }; return 7;'),/E_STDOUT_PROFILE/],
 [wrap('defer stdio.stdout.write(7); return 7;'),/E_STDOUT_LITERAL/],
 [wrap('defer stdio.stdout.write("A"); '.repeat(9)+'return 7;'),/E_MATCH_DEFER_LIMIT/],
 [wrap('stdio.stdout.write("A"); '.repeat(33)+'return 7;'),/E_MATCH_STDOUT_LIMIT/],
 [wrap('defer stdio.stdout.write("A"); return false;'),/boolean value cannot be used as non-bool/],
 ['fnc choose(int stdio): int { return match true over on true -> { defer stdio.stdout.write("A"); return 1; } on false -> 2 end; } pub fnc main(): int { return choose(1); }',/E_STDOUT_PROFILE|reserved/i]
 ];
 const failures=[];
 for(const [source,pattern] of cases){try{assert.throws(()=>compileProgramV2(source,opts),pattern,source);}catch(e){failures.push(e.stack);}}
 assert.equal(failures.length,0,failures.join('\n'));
});
