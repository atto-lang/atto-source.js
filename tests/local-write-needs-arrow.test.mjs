// A variable gets a new value only through `set name <- value`. `name = value` and
// `set name = value` are errors in every front end of this compiler.
import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileVerifiedStrict} from '../src/program-v2.mjs';
import {compileAttachedStruct} from '../src/attached-struct-v1.mjs';
import {compileCountedReadyV1} from '../src/counted-select-ready-compiler.mjs';

const cell=`define struct Cell { int value; } with {
 constructor(int value){self.value=value;}
 mtd int • read(){return self.value;}
}
`;
const quantity='define dimension Time; define unit Second: Time; type Duration = int where units in Second; ';
const forms={
  ordinary:[body=>'pub fnc main(): int { let n = 1; '+body+' return n; }',compileProgramV2,'2'],
  attached:[body=>cell+'pub fnc main():int { let n=Cell(1); '+body+' return n.read(); }',compileAttachedStruct,'Cell(2)'],
  verified:[body=>quantity+'pub fnc main() -> int { let int n = 1; '+body+' return n; }',compileVerifiedStrict,'2'],
  counted:[body=>'suspends fnc main(): int { const Channel<int> a = Channel.new<int>(1); writech a, 1; let int n = 1; '+body+
    ' const Array[int] b = await select<int>(1) { when readch a: int x -> { return x; } }; return b[0]; }',compileCountedReadyV1,'2'],
};
for(const [name,[program,compile,value]] of Object.entries(forms)){
  test(name+': set n <- value compiles',()=>{compile(program('set n <- '+value+';'));});
  for(const write of ['n = '+value+';','set n = '+value+';'])
    test(name+': '+write,()=>assert.throws(()=>compile(program(write)),/set (n|name) <- value/));
}
