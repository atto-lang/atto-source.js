import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';

// Compare generated ESM against a separate small-step control-flow machine.
// Finite bounds only; no claim about arbitrary programs, suspension or stack placement.
const source=`pub fnc main(int n,int m,int stop,int skip,int end): int {
  let int i=0; let int j=0; let int total=0; let int trace=0;
  while i<n do
    set j <- 0;
    while j<m do
      set j <- j+1;
      set trace <- trace+1;
      if j eq skip then continue; fi
      if j eq end then break; fi
      if i+j eq stop then return 100000+100*total+trace; fi
      set total <- total+i+j;
    done
    set trace <- trace+10;
    set i <- i+1;
  done
  return 100*total+trace;
}`;
function reference(n,m,stop,skip,end,mutation=''){
 let i=0,j=0,total=0,trace=0,pc='outer',steps=0;
 for(;;){
  assert.ok(++steps<=400,'reference failed to terminate');
  switch(pc){
   case 'outer': if(i>=n)return 100*total+trace; j=0;pc='inner';break;
   case 'inner':if(j>=m){pc='tail';break;} j++;trace++;pc='skip';break;
   case 'skip':pc=j===skip?(mutation==='continueOuter'?'tail':'inner'):'end';break;
   case 'end':if(j===end){if(mutation==='breakOuter')return 100*total+trace;pc='tail';}else pc='stop';break;
   case 'stop':if(i+j===stop){if(mutation==='returnAsBreak'){pc='tail';break;}return 100000+100*total+trace;}pc='add';break;
   case 'add':total+=i+j;pc='inner';break;
   case 'tail':trace+=10;i++;pc='outer';break;
   default:throw Error('invalid reference state');
  }
 }
}
test('compiled nested loops refine finite small-step exit routing with observable state',async()=>{
 const ir=compileToProgramIRV2(source),esm=compileProgramV2(source);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
 const mod=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
 const mutations={continueOuter:0,breakOuter:0,returnAsBreak:0};let cases=0,early=0;
 for(let n=0;n<=4;n++)for(let m=0;m<=4;m++)for(let stop=-1;stop<=8;stop++)for(let skip=0;skip<=4;skip++)for(let end=0;end<=4;end++){
  const args=[n,m,stop,skip,end],expected=reference(...args);
  assert.equal(mod.main(...args.map(BigInt)),BigInt(expected),args.join(','));
  if(expected>=100000)early++;
  for(const k of Object.keys(mutations))if(reference(...args,k)!==expected)mutations[k]++;
  cases++;
 }
 assert.equal(cases,6250);assert.ok(early>0);
 for(const n of Object.values(mutations))assert.ok(n>0);
 console.log('ORDINARY_LOOP_SMALL_STEP '+JSON.stringify({cases,early,mutations}));
});
