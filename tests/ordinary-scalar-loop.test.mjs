import test from 'node:test';
import assert from 'node:assert/strict';
import {compileProgramV2,compileToProgramIRV2,compileProgramIRV2} from '../src/program-v2.mjs';
const source=body=>'pub fnc main(int n): int { '+body+' }';
async function guest(src){
 const ir=compileToProgramIRV2(src), esm=compileProgramV2(src);
 assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(ir))),esm);
 assert.equal(compileProgramV2(src),esm);
 return import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
}
test('ordinary while sequential mutation, branch scope, zero iterations and early return',async()=>{
 const src='fnc twice(int x): int { return x*2; } '+source('let int i=0; let int sum=0; while i<n do const v=twice(i); if i eq 3 then return sum+100; else set sum <- sum+v; fi set i <- i+1; done return sum;');
 const m=await guest(src);
 for(let n=-2n;n<=10n;n++){
  let expected=0n;for(let i=0n;i<n;i++){if(i===3n){expected+=100n;break;}expected+=2n*i;}
  assert.equal(m.main(n),expected);
 }
 const second=await guest(source('let int i=0; let int sum=0; while i<n { set sum <- sum+i; set i <- i+1; } while i>0 do set i <- i-1; set sum <- sum+i; done return sum;'));
 for(let n=0n;n<=20n;n++)assert.equal(second.main(n),n*(n-1n));
});
test('loop evaluates selected return and checked arithmetic only on reached path',async()=>{
 const m=await guest(source('let int i=0; while i<n do if i eq 0 then return 42; fi set i <- i+9223372036854775807; done return 7;'));
 assert.equal(m.main(0n),7n);assert.equal(m.main(1n),42n);
 const x=await guest(source('let int i=9223372036854775807; while n>0 do set i <- i+1; return i; done return i;'));
 assert.equal(x.main(0n),9223372036854775807n);
 assert.throws(()=>x.main(1n),/overflow/i);
});
test('loop source denies nonmutable state, scope escape and unsupported statements',()=>{
 for(const body of ['const i=0; while i<n do set i <- i+1; done return i;', 'while n>0 do set n <- n-1; done return n;', 'let int i=0; while i<n do const v=i; set i <- i+1; done return v;', 'let int i=0; while i<n do const v=i; set v <- 1; done return i;', 'let int i=0; while i do set i <- 1; done return i;', 'let int i=0; while i<n do return true; done return i;', 'while n>0 do defer stdio.out.write("x"); done return 0;', 'while n>0 do while n do return 1; done done return 0;'])
   assert.throws(()=>compileProgramV2(source(body)),body);
});
test('ordinary loop IR rejects forged slot, type and unsupported step',()=>{
 const src=source('let int i=0; while i<n do const v=i+1; set i <- v; done return i;');
 const ir=compileToProgramIRV2(src);
 const find=x=>{if(x?.kind==='ordinaryLoop')return x;if(x&&typeof x==='object')for(const v of Object.values(x)){const z=find(v);if(z)return z;}};
 for(const mutate of [x=>{x.steps[1].slot=x.steps[0].slot;},x=>{x.condition={kind:'int',value:'1'};},x=>{x.steps[0].kind='loopExit';},x=>{x.states[0].slot=x.states[0].init.slot;},x=>{x.body={kind:'capture',slot:x.steps[0].slot};}]){
  const copy=JSON.parse(JSON.stringify(ir));mutate(find(copy));assert.throws(()=>compileProgramIRV2(copy));
 }
});

test('nested scalar loop and nearest-loop exits refine independent bounded oracle',async()=>{
 const src='pub fnc main(int n,int m,int stop,int skip,int end): int { let int i=0; let int j=0; let int total=0; while i<n do set j <- 0; while j<m { set j <- j+1; if j eq skip then continue; fi if j eq end then break; fi if i+j eq stop then return 1000+total; fi set total <- total+i*10+j; } set i <- i+1; done return total; }';
 const f=await guest(src);let cases=0, early=0;
 for(let n=0n;n<=5n;n++)for(let m=0n;m<=5n;m++)for(let stop=-1n;stop<=10n;stop++)for(let skip=0n;skip<=5n;skip++)for(let end=0n;end<=5n;end++){
  let total=0n,returned=false;
  outer:for(let i=0n;i<n;i++)for(let j=1n;j<=m;j++){
   if(j===skip)continue;
   if(j===end)break;
   if(i+j===stop){total+=1000n;returned=true;break outer;}
   total+=i*10n+j;
  }
  assert.equal(f.main(n,m,stop,skip,end),total);cases++;if(returned)early++;
 }
 assert.equal(cases,15552);assert.ok(early>0);
 console.log('ORDINARY_NESTED_LOOP_DIFFERENTIAL cases='+cases+' early='+early);
});
test('nested loop shares outer state and confines local captures; exits are terminal',async()=>{
 const m=await guest(source('let int i=0; let int j=0; while i<n do const v=i; set j <- 0; while j<2 do const w=v+j; if w eq 3 then return 99; fi set j <- j+1; done set i <- i+1; done return i;'));
 assert.equal(m.main(0n),0n);assert.equal(m.main(2n),2n);assert.equal(m.main(3n),99n);
 for(const body of [
  'let int i=0; while i<n do while i<n do const v=i; break; done return v; done return i;',
  'let int i=0; while i<n do break; set i <- i+1; done return i;',
  'let int i=0; while i<n do if i eq 0 then break; else continue; fi set i <- i+1; done return i;',
  'break; return 0;','continue; return 0;'
 ])assert.throws(()=>compileProgramV2(source(body)),body);
});
test('nested ordinary loop IR rejects out-of-scope captures and dead or embellished exits',()=>{
 const ir=compileToProgramIRV2(source('let int i=0; while i<n do while i<n do const v=i; set i <- v+1; break; done set i <- i+1; done return i;'));
 const find=x=>{if(x?.kind==='ordinaryLoop')return x;if(x&&typeof x==='object')for(const v of Object.values(x)){const z=find(v);if(z)return z;}};
 for(const mutate of [
  x=>{x.steps[1].value={kind:'capture',slot:x.steps[0].steps[0].slot};},
  x=>{x.steps[0].steps.push({kind:'set',slot:x.states[0].slot,value:{kind:'int',value:'0'}});},
  x=>{x.steps[0].steps.at(-1).label='outer';},
  x=>{x.steps[0].condition={kind:'int',value:'0'};}
 ]){const copy=JSON.parse(JSON.stringify(ir));mutate(find(copy));assert.throws(()=>compileProgramIRV2(copy));}
});

test('nested mutable scalar locals reinitialize on each iteration and remain lexically scoped',async()=>{
 const m=await guest('pub fnc main(int n,int m,int stop): int { let int i=0; let int total=0; while i<n do let int j=0; let int acc=i; while j<m do set j <- j+1; if j eq 2 then continue; fi if i+j eq stop then return 10000+total+acc; fi set acc <- acc+j; done set total <- total+acc; set i <- i+1; done return total; }');
 let cases=0;
 for(let n=0n;n<=8n;n++)for(let k=0n;k<=8n;k++)for(let stop=-1n;stop<=16n;stop++){
  let total=0n,result;
  outer:for(let i=0n;i<n;i++){let acc=i;for(let j=1n;j<=k;j++){if(j===2n)continue;if(i+j===stop){result=10000n+total+acc;break outer;}acc+=j;}total+=acc;}
  assert.equal(m.main(n,k,stop),result??total);cases++;
 }
 assert.equal(cases,1458);console.log('ORDINARY_MUTABLE_LOCAL_DIFFERENTIAL cases='+cases);
});
test('nested mutable local scope and definite initialization controls',()=>{
 for(const body of [
 'let int i=0; while i<n do let int j=j+1; break; done return i;',
 'let int i=0; while i<n do let int j=0; break; done return j;',
 'let int i=0; while i<n do if i eq 0 then let int j=0; fi set j <- 1; break; done return i;',
 'let int i=0; while i<n do let int i=0; break; done return i;',
 'let int i=0; while i<n do let bool j=true; break; done return i;',
 'let int i=0; while i<n do let int j; break; done return i;'
 ])assert.throws(()=>compileProgramV2(source(body)),body);
 const ir=compileToProgramIRV2(source('let int i=0; while i<n do let int j=0; set j <- j+1; set i <- i+j; done return i;'));
 const find=x=>{if(x?.kind==='ordinaryLoop')return x;if(x&&typeof x==='object')for(const v of Object.values(x)){const z=find(v);if(z)return z;}};
 for(const mutate of [x=>{x.steps[0].kind='bind';},x=>{x.steps[0].init={kind:'capture',slot:x.steps[0].slot};},x=>{x.body={kind:'capture',slot:x.steps[0].slot};}]){
  const copy=JSON.parse(JSON.stringify(ir));mutate(find(copy));assert.throws(()=>compileProgramIRV2(copy));
 }
});

test('sibling local slots are independent and initialization is per iteration',async()=>{
 const m=await guest(source('let int i=0; let int sum=0; while i<n do if i<3 then let int v=i; set v <- v+10; set sum <- sum+v; else let int v=i; set v <- v+20; set sum <- sum+v; fi let int v=i; set v <- v+1; set sum <- sum+v; set i <- i+1; done return sum;'));
 for(let n=0n;n<=64n;n++){
  let expected=0n;for(let i=0n;i<n;i++)expected+=(i<3n?10n:20n)+2n*i+1n;
  assert.equal(m.main(n),expected);
 }
 const ir=compileToProgramIRV2(source('let int i=0; while i<n do if i eq 0 then let int v=1; set i <- v; else let int v=2; set i <- v; fi done return i;'));
 const find=x=>{if(x?.kind==='ordinaryLoop')return x;if(x&&typeof x==='object')for(const v of Object.values(x)){const z=find(v);if(z)return z;}};
 for(const mutate of [
  x=>{const b=x.steps[0];b.no[1].value={kind:'capture',slot:b.yes[0].slot};},
  x=>{const b=x.steps[0];b.no[0].slot=b.yes[0].slot;},
  x=>{const b=x.steps[0];b.no[1].slot=b.yes[0].slot;},
  x=>{const b=x.steps[0];b.no[0].init={kind:'capture',slot:b.yes[0].slot};}
 ]){const copy=JSON.parse(JSON.stringify(ir));mutate(find(copy));assert.throws(()=>compileProgramIRV2(copy));}
 console.log('ORDINARY_LEXICAL_SCOPE_DIFFERENTIAL cases=65 malformed_ir=4');
});

test('canonical explicit mutation inside ordinary loop uses the same checked slots',async()=>{
 const m=await guest('pub fnc main(int n): int { let mut int i=0; let mut int sum=0; while i<n do let mut int x=i; set x <- x+1; set sum <- sum+x; set i <- i+1; done return sum; }');
 for(let n=-2n;n<=20n;n++)assert.equal(m.main(n),n<0n?0n:n*(n+1n)/2n);
 for(const body of ['const i=0; while n>0 do set i <- 1; done return i;', 'while n>0 do set n <- n-1; done return n;', 'let mut int i=0; while i<n do set missing <- i; done return i;', 'let mut int i=0; while i<n do set i <- false; done return i;']){
   assert.throws(()=>compileProgramV2(source(body)),body);
 }
});
