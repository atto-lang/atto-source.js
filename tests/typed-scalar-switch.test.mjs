import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
import {validateProgramIRV2} from '../src/program-ir-v2.mjs';
// Same seven positive and eight negative sources as Rust/LLVM shared
// typed-switch-guest.mjs (source blob 30a6d395ac6644527c3b2599ee099b03b0d400f6).
const positives = [
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> 42, default -> 7 end; }',42n],
 ['pub fnc main(): int { return switch<int> 2 over case 1 -> 7, default -> { return 42; } end; }',42n],
 ['pub fnc main(): int { return switch<int> true over case true -> { return 42; } case false -> 7 end; }',42n],
 ['pub fnc main(): int { return switch<int> -1 over case -1 -> 42, default -> 7 end; }',42n],
 ['pub fnc main(): int { return switch<int> -9223372036854775808 over case -9223372036854775808 -> 42, default -> 7 end; }',42n],
 ['pub fnc main(): int { return switch<int> 1 over case 1 when false -> 7, default -> 42 end; }',42n],
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> { if true { return 42; } else { return 7; } } default -> 8 end; }',42n]
];
const negatives = [
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> 7, case 1 -> 8, default -> 42 end; }',/E_SWITCH_COVERAGE/],
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> 7 end; }',/E_SWITCH_COVERAGE/],
 ['pub fnc main(): int { return switch<int> true over case true when false -> 7, case false -> 42 end; }',/E_SWITCH_COVERAGE/],
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> { return false; } default -> 42 end; }',/bool|int|type/i],
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> {} default -> 42 end; }',/E_SWITCH_RESULT|RETURN_VALUE_REQUIRED/],
 ['pub fnc main(): int { return switch<int> 1 over case 1 -> { return; } default -> 42 end; }',/E_SWITCH_RESULT|RETURN_VALUE_REQUIRED/],
 ['pub fnc main(): int { return switch<int> 1 over case name -> 7, default -> 42 end; }',/E_SWITCH_LABEL|expected/i],
 ['pub fnc main(): int { return switch 1 over case 1 -> 42, default -> 7 end; }',/E_SWITCH_LABEL|expected/i]
];

test('typed scalar switch real emitted ESM matches shared guest cases',async()=>{
 for(const [source,expected] of positives){
   const ir=compileToProgramIRV2(source);
   const roundtrip=validateProgramIRV2(JSON.parse(JSON.stringify(ir)));
   assert.deepEqual(roundtrip,ir);
   const esm=compileProgramIRV2(roundtrip);
   assert.equal(esm,compileProgramV2(source));
   const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
   assert.equal(guest.main(),expected,source);
 }
});
test('typed scalar switch diagnostic-specific negative shared cases',()=>{
 for(const [source,pattern] of negatives)assert.throws(()=>compileProgramV2(source),pattern,source);
});
test('guarded labels do not establish coverage; disabled body is still typed',()=>{
 for(const source of [
  'pub fnc main(): int { return switch<int> true over case true when true -> 42, case false -> 7 end; }',
  'pub fnc main(): int { return switch<int> 1 over case 1 when false -> false, default -> 42 end; }',
  'pub fnc main(): int { return switch<int> 1 over case 1 when 1 -> 42, default -> 0 end; }',
  'pub fnc main(): int { return switch<int> true over case 1 -> 42, default -> 0 end; }'
 ])assert.throws(()=>compileProgramV2(source));
});
