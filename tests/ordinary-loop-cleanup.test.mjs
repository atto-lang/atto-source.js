import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const opts={stdout:true};
async function load(source){
 const ir=compileToProgramIRV2(source,opts),esm=compileProgramV2(source,opts);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir)),opts),esm);
 assert.equal(compileProgramV2(source,opts),esm);
 return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
}
const source=`pub fnc main(int n,int m,int skip,int end,int stop): int {
 defer stdio.out.write("R");
 let int i=0;let int j=0;let int total=0;
 while i<n do
  defer stdio.out.write("A");set j <- 0;
  while j<m do
   defer stdio.out.write("B");set j <- j+1;
   if j eq skip then continue; fi
   defer stdio.out.write("C");
   if j eq end then break; fi
   if i+j eq stop then defer stdio.out.write("D");return 1000+total; fi
   set total <- total+i+j;
  done
  defer process.stdout.write("E");set i <- i+1;
 done
 return total;
}`;
function oracle(n,m,skip,end,stop){
 let result=0,trace='';
 for(let i=0;i<n;i++){
  for(let j=1;j<=m;j++){
   if(j===skip){trace+='B';continue;}
   if(j===end){trace+='CB';break;}
   if(i+j===stop)return {result:1000+result,trace:trace+'DCBAR'};
   result+=i+j;trace+='CB';
  }
  trace+='EA';
 }
 return {result,trace:trace+'R'};
}
test('ordinary loop literal cleanup exactly once on reached scopes and all normal exit routes',async()=>{
 const m=await load(source);let cases=0,records=0,early=0;
 for(let n=0;n<=3;n++)for(let k=0;k<=3;k++)for(let skip=0;skip<=3;skip++)for(let end=0;end<=3;end++)for(let stop=-1;stop<=6;stop++){
  const args=[n,k,skip,end,stop],expected=oracle(...args),out=[];
  assert.equal(m.main(s=>{out.push(s);},...args.map(BigInt)),BigInt(expected.result));
  assert.deepEqual(out,[...expected.trace]);cases++;records+=out.length;if(expected.result>=1000)early++;
 }
 assert.equal(cases,2048);assert.ok(early>0);assert.ok(records>cases);
 console.log('ORDINARY_LOOP_CLEANUP_DIFFERENTIAL '+JSON.stringify({cases,records,early}));
});
test('loop cleanup unwinds on checked arithmetic fault and still drains older handlers on sink fault',async()=>{
 const m=await load('pub fnc main(): int { defer stdio.out.write("R"); let int i=9223372036854775807; while i>0 do defer stdio.out.write("A"); while i>0 do defer stdio.out.write("B"); set i <- i+1; defer stdio.out.write("X"); break; done break; done return i; }');
 for(const fail of [null,'B','A']){
  const out=[];
  assert.throws(()=>m.main(s=>{out.push(s);if(s===fail)throw Error('sink');}),fail?/stdout capability failed/:/overflow/i);
  assert.deepEqual(out,['B','A','R']);
 }
});
test('loop literal cleanup remains explicitly capability gated and bounded',()=>{
 const wrap=body=>'pub fnc main(int n): int { while n>0 do '+body+' break; done return 0; }';
 const good=wrap('defer stdio.out.write("A");');
 assert.throws(()=>compileProgramV2(good),/E_STDOUT_PROFILE/);
 const ir=compileToProgramIRV2(good,opts);
 assert.throws(()=>compileProgramIRV2(ir),/E_STDOUT_PROFILE/);
 for(const body of ['defer stdio.out.write(42);','defer { return 42; };','defer stdio.out.write("A"); '.repeat(9),'let int stdio=0; defer stdio.out.write("A");','defer stdio.out.write("'+ 'a'.repeat(257)+'");'])
  assert.throws(()=>compileProgramV2(wrap(body),opts),body);
 const find=x=>{if(x?.kind==='loopStdoutDefer')return x;if(x&&typeof x==='object')for(const v of Object.values(x)){const z=find(v);if(z)return z;}};
 for(const mutate of [x=>{x.message=1;},x=>{x.message='a'.repeat(257);},x=>{x.slot=1;}]){
  const copy=JSON.parse(JSON.stringify(ir));mutate(find(copy));assert.throws(()=>compileProgramIRV2(copy,opts));
 }
});

test('counted-loop continue runs cleanup before the next increment and break skips increment',async()=>{
 const overflow=await load('pub fnc main(): int { defer stdio.out.write("R"); for (let int i=9223372036854775807; i>0; set i <- i+1) do defer stdio.out.write("C"); continue; done return 0; }');
 const trace=[];
 assert.throws(()=>overflow.main(s=>{trace.push(s);}),/overflow/i);
 assert.deepEqual(trace,['C','R']);
 const exit=await load('pub fnc main(): int { defer stdio.out.write("R"); for (let int i=9223372036854775807; i>0; set i <- i+1) do defer stdio.out.write("B"); break; done return 42; }');
 trace.length=0;
 assert.equal(exit.main(s=>{trace.push(s);}),42n);
 assert.deepEqual(trace,['B','R']);
});
