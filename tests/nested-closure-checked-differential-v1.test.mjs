import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';
// Finite differential test of actual compiler-generated guest code, not a proof
// of all closure expressions, allocation measurements or general closure support.
// Oracle composes exact BigInt arithmetic with an i64 range check at every step.
async function qualifyNested(compile,execute) {
  const min=-(1n<<63n),max=(1n<<63n)-1n;
  const edges=[min,min+1n,-3037000500n,-2n,-1n,0n,1n,2n,3037000500n,max-1n,max];
  const arithmetic=(a,b,op)=>op==='+'?a+b:op==='-'?a-b:a*b;
  function oracle(x,c,op,depth,mutant=0){
    for(let i=0;i<depth;i++){
      x=arithmetic(x,c,op);
      if(mutant===1)x=BigInt.asIntN(64,x);
      else if(mutant!==2&&(x<min||x>max))return "trap";
    }
    return x<min||x>max?"trap":x;
  }
  let cases=0,values=0,traps=0,repeat=0,wrapDetected=0,finalOnlyDetected=0;
  for(const x of edges)for(const c of edges)for(const op of ['+','-','*'])for(let depth=1;depth<=4;depth++){
    const expected=oracle(x,c,op,depth);
    if(oracle(x,c,op,depth,1)!==expected)wrapDetected++;
    if(oracle(x,c,op,depth,2)!==expected)finalOnlyDetected++;
    let expr=String(x);for(let i=0;i<depth;i++)expr='f('+expr+')';
    for(const prefix of ['<int>','int •']){
      const source='pub fnc main():int { const offset = '+c+'; const f = '+prefix+' |int x| -> x '+op+' offset; return '+expr+'; }';
      const code=compile(source);
      if(code!==compile(source))throw Error("nondeterminism: "+source);
      const main=await execute(code);
      for(let r=0;r<2;r++){
        let got;
        try{got=main()}catch(e){if(!/E_OVERFLOW/.test(String(e)))throw e;got="trap"}
        if(got!==expected)throw Error("mismatch "+source+": "+String(got)+" != "+String(expected));
        if(r)repeat++;
      }
      cases++;if(expected==="trap")traps++;else values++;
    }
  }
  if(cases!==2904||!values||!traps||!wrapDetected||!finalOnlyDetected||repeat!==cases)throw Error("vacuous coverage");
  return {cases,values,traps,repeat,wrapDetected,finalOnlyDetected};
}
test('nested scalar closures preserve signed i64 intermediate failures', async () => {
  const result=await qualifyNested(compile,async code=>{
    const mod=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
    return mod.main;
  });
  assert.deepEqual(result,{"cases":2904,"values":1622,"traps":1282,"repeat":2904,"wrapDetected":641,"finalOnlyDetected":2});
});

// Noncommutative argument positions distinguish operand swaps that addition hides.
const operandCases = [["right-nested","const f = <int> |int x,int y| -> x-y; return f(50,f(11,3));"],["weighted-right","const f = int • |int x,int y| -> x*2-y; return f(25,f(6,4));"],["both-nested","const f = <int> |int x,int y| -> x-y; return f(f(70,20),f(15,7));"],["shadow-right","const x = 99; const f = <int> |int x,int y| -> x-y; return f(53,f(17,6));"],["right-capture","const bias = 3; const f = int • |int x,int y| -> x-y+bias; return f(f(50,4),10);"]];
for (const [id,body] of operandCases) test('nested operand identity '+id, async () => {
  const source='pub fnc main():int { '+body+' }';
  const code=compile(source); assert.equal(code,compile(source));
  const {main}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
  assert.equal(main(),42n); assert.equal(main(),42n);
});
test('right nested argument preserves checked overflow', async () => {
  const source="pub fnc main():int { const f = <int> |int x,int y| -> x-y; return f(42,f(9223372036854775807,-1)); }";
  const code=compile(source); const {main}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(code));
  assert.throws(()=>main(),/E_OVERFLOW/); assert.throws(()=>main(),/E_OVERFLOW/);
});

test('compound leading scalar bodies preserve precedence, association and intermediate traps', async () => {
  for (const prefix of ['<int>', 'int •']) {
    const source=(body,call)=>'pub fnc main():int { const f = '+prefix+' |int x,int y| -> '+body+'; return '+call+'; }';
    for (const [body,call,want] of [['x-y*2','f(50,4)',42n],['x-y-2','f(50,6)',42n],['x*-2+y','f(-20,2)',42n],['x+2*y','f(40,1)',42n]]) {
      const {main}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(source(body,call))));
      assert.equal(main(),want);
    }
    const {main}=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compile(source('x+1-1','f(9223372036854775807,0)'))));
    assert.throws(()=>main(),/E_OVERFLOW/);
    for (const bad of ['x+1+unknown','x+1+true','x+1/2','x'+'+1'.repeat(9)])
      assert.throws(()=>compile(source(bad,'f(42,0)')),/error:/);
  }
});
