import test from 'node:test';
import assert from 'node:assert/strict';
// Bounded independent abstract scope-stack reference. A loop frame is kept on continue,
// removed on break; normal means one lexical frame exits. No runtime lowering claim.
// Induction: removing the last frame reverses only its own acquisition order,
// leaving the retained prefix invariant; induction on removed frames yields the trace.
function verifyCleanupReference(){
  let cases=0,invalid=0;const detected=[0,0,0,0];
  const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  for(let n=2;n<=6;n++)for(let mask=0;mask<(1<<(n-1));mask++)for(let enc=0;enc<3**n;enc++){
    const frames=Array.from({length:n},(_,i)=>({kind:i===0?'function':(mask&(1<<(i-1)))?'loop':'block',resources:Array.from({length:Math.floor(enc/3**i)%3},(_,j)=>i+':'+j)}));
    for(const exit of ['normal','return','break','continue']){
      const target=frames.findLastIndex(f=>f.kind==='loop');
      if((exit==='break'||exit==='continue')&&target<0){invalid++;continue;}
      const keep=exit==='return'?0:exit==='normal'?n-1:exit==='break'?target:target+1;
      const reference=frames.flatMap((f,i)=>i>=keep?f.resources:[]).reverse();
      const stack=frames.map(f=>f.resources.slice()), trace=[];
      while(stack.length>keep){const current=stack.pop();while(current.length)trace.push(current.pop());}
      if(!eq(trace,reference)||stack.length!==keep||new Set(trace).size!==trace.length)throw Error('cleanup refinement');
      if(!eq(stack,frames.slice(0,keep).map(f=>f.resources)))throw Error('retained scope changed');
      const mutants=[frames.slice(Math.max(0,keep-1)).flatMap(f=>f.resources).reverse(),reference.slice().reverse(),reference.concat(reference.slice(0,1)),reference.slice(1)];
      mutants.forEach((v,i)=>{if(!eq(v,reference))detected[i]++;});cases++;
    }
  }
  if(detected.some(n=>n===0))throw Error('undetected mutation');
  return {cases,invalid,detected};
}
test('bounded abstract cleanup reference and mutation controls',()=>assert.deepEqual(verifyCleanupReference(),{"cases":109782,"invalid":2178,"detected":[54528,58325,78010,78010]}));
