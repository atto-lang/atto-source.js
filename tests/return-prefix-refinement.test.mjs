import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,compileToIR} from '../src/compiler.mjs';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const load=source=>import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source));
test('actual ESM and bounded grammar refinement across independent JS frontends',async()=>{
  const tokens=['<-','•','< -','*','->',':'];
  const words=['',...tokens,...tokens.flatMap(a=>tokens.map(b=>a+' '+b))];
  let positive=0,negative=0;
  for(const intro of ['','fnc ','routine ']){
    for(const word of words){
      const src=intro+'<int> '+word+' twice(int x) { return x * 2; } pub fnc main(): int { return twice(21); }';
      const expected=['','<-','•'].includes(word);
      for(const [parse,emit] of [[compileToIR,compile],[compileToProgramIRV2,compileProgramV2]]){
        if(expected){
          parse(src);const g=await load(emit(src));assert.equal(g.main(),42n,src);positive++;
        }else{
          assert.throws(()=>parse(src),undefined,src);assert.throws(()=>emit(src),undefined,src);negative++;
        }
      }
    }
  }
  for(const intro of ['','fnc ','routine '])for(const sep of ['<-','•']){
    const src=intro+'int '+sep+' twice(int x) { return x * 2; } pub fnc main(): int { return twice(21); }';
    for(const emit of [compile,compileProgramV2]){assert.equal((await load(emit(src))).main(),42n);positive++;}
  }
  for(const emit of [compile,compileProgramV2])for(const suffix of [': int','-> int']){
    assert.throws(()=>emit('fnc <int> main() '+suffix+' {return 42;}'));negative++;
  }
  const src='pub <int> • main(){return 42;}';
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(src)))),compileProgramV2(src));
  console.log('JS_NATIVE_ESM_GUESTS='+positive+' NEGATIVE_HEADER_CASES='+negative);
});
