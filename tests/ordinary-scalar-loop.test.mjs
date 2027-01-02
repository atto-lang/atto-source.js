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

// The shared-library guests use the canonical counted loop spelling. Check
// nearest-loop control transfer, binder scope and increment behavior directly.
test('counted nested loops preserve scope, continue, break and return', async () => {
  const src=`pub fnc main(int n,int m,int skip,int end,int stop): int {
    let int total=0;
    let int iterations=0;
    for (let int i=0; i<n; set i <- i+1) do
      for (let mut int j=0; j<m; set j <- j+1) do
        set iterations <- iterations+1;
        if iterations>1000 do return -1; fi
        val bool selected=j!=skip;
        if !selected do continue; fi
        if j==end do break; fi
        if i+j==stop do return 1000+total; fi
        set total <- total+i*10+j;
      done
      set total <- total+100;
    done
    return total;
  }`;
  const module=await guest(src);
  let cases=0;
  for(let n=0n;n<=4n;n++)for(let m=0n;m<=4n;m++){
    for(let skip=-1n;skip<=4n;skip++)for(let end=-1n;end<=4n;end++)for(let stop=-1n;stop<=8n;stop++){
      let expected=0n,early=null;
      outer:for(let i=0n;i<n;i++){
        for(let j=0n;j<m;j++){
          if(j===skip)continue;
          if(j===end)break;
          if(i+j===stop){early=1000n+expected;break outer;}
          expected+=i*10n+j;
        }
        expected+=100n;
      }
      assert.equal(module.main(n,m,skip,end,stop),early??expected);
      cases++;
    }
  }
  assert.equal(cases,9000);
  console.log('COUNTED_LOOP_DIFFERENTIAL cases='+cases);
});

test('counted loop increments only after a reached fallthrough or continue', async () => {
  const max='9223372036854775807';
  const zero=await guest(source(`for (let int i=${max}; i<${max}; set i <- i+1) do return 1; done return 42;`));
  const exit=await guest(source(`for (let int i=${max}; i<=${max}; set i <- i+1) do break; done return 42;`));
  const early=await guest(source(`for (let int i=${max}; i<=${max}; set i <- i+1) do return 42; done return 0;`));
  const reached=await guest(source(`for (let int i=${max}; i<=${max}; set i <- i+1) do continue; done return 42;`));
  assert.equal(zero.main(0n),42n);
  assert.equal(exit.main(0n),42n);
  assert.equal(early.main(0n),42n);
  assert.throws(()=>reached.main(0n),/overflow/i);
  const reuse=await guest(source('let int total=0; for (let int i=0; i<3; set i <- i+1) do set total <- total+i; done for (let int i=0; i<2; set i <- i+1) do set total <- total+i; done let int i=38; return total+i;'));
  assert.equal(reuse.main(0n),42n);
});

test('counted loop rejects binder escape, unsupported updates and forged boolean slots',()=>{
  for(const body of [
    'for (let int i=0; i<n; set i <- i+1) do break; done return i;',
    'let int i=0; for (let int i=0; i<n; set i <- i+1) do break; done return i;',
    'for (let int i=i; i<n; set i <- i+1) do break; done return 0;',
    'for (let int i=0; i<n; set n <- n+1) do break; done return 0;',
    'for (let int i=0; i; set i <- i+1) do break; done return 0;',
    'for (let int i=0; i<n; set i <- false) do break; done return 0;',
    'for (let int i=0; i<n; set i <- i+1) do val bool b=1; break; done return 0;',
    'for (let int i=0; i<n; set i <- i+1) do val bool b=true; set b <- false; break; done return 0;',
    'for (let int i=0; i<n; set i <- i+1) do val bool b=true; break; done if b do return 1; fi return 0;'
  ])assert.throws(()=>compileProgramV2(source(body)),body);
  const ir=compileToProgramIRV2(source('for (let int i=0; i<n; set i <- i+1) do val bool b=i==n; if b do break; fi done return 42;'));
  function find(x,kind){
    if(x?.kind===kind)return x;
    if(x&&typeof x==='object')for(const value of Object.values(x)){const match=find(value,kind);if(match)return match;}
  }
  for(const mutate of [
    x=>{find(x,'boolBind').init={kind:'int',value:'1'};},
    x=>{find(x,'boolBind').kind='bind';},
    x=>{find(x,'boolCapture').kind='capture';},
    x=>{find(x,'ordinaryLoop').body={kind:'boolCapture',slot:find(x,'boolBind').slot};}
  ]){
    const copy=JSON.parse(JSON.stringify(ir));mutate(copy);assert.throws(()=>compileProgramIRV2(copy));
  }
});

test('module scalar loops preserve typed bool and int return paths', async () => {
  const module=await guest(`define module planning as
    fnc fits(int n, int limit): bool {
      let mut int used=0;
      for (let int i=0; i<n; set i <- i+1) do
        if used>=limit do return false; fi
        set used <- used+1;
      done
      return n>=0 && limit>=0;
    }
    pub fnc allowed(int n,int limit): bool { return fits(n,limit); }
    pub fnc sum(int n): int {
      let int i=0; let int total=0;
      while i<n do set total <- total+i; set i <- i+1; done
      return total;
    }
  end
  pub fnc main(): bool { return planning.allowed(3,3); }`);
  assert.equal(module.main(),true);
  assert.equal(Object.hasOwn(module.planning,'fits'),false);
  for(let n=-1n;n<=12n;n++){
    assert.equal(module.planning.sum(n),n<0n?0n:n*(n-1n)/2n);
    for(let limit=-1n;limit<=12n;limit++)
      assert.equal(module.planning.allowed(n,limit),n>=0n&&limit>=0n&&n<=limit);
  }
});

test('module bool loops reject invalid return types and malformed loop state',()=>{
  const wrap=body=>'define module planning as pub fnc fits(int n): bool { '+body+' } end';
  for(const body of [
    'let int i=0; while i<n do return 1; done return true;',
    'let int i=0; while i<n do set i <- i+1; done return 1;',
    'let int i=0; while i<n do val bool b=true; set b <- false; done return true;',
    'let int i=0; while i<n do defer stdio.out.write("x"); break; done return true;'
  ])assert.throws(()=>compileProgramV2(wrap(body)),body);
  const ir=compileToProgramIRV2(wrap('let int i=0; while i<n do if i==1 do return false; fi set i <- i+1; done return true;'));
  function find(x,kind){
    if(x?.kind===kind)return x;
    if(x&&typeof x==='object')for(const child of Object.values(x)){const result=find(child,kind);if(result)return result;}
  }
  for(const mutate of [
    x=>{find(x,'return').value={kind:'int',value:'1'};},
    x=>{find(x,'ordinaryLoop').body={kind:'int',value:'1'};},
    x=>{find(x,'set').value={kind:'bool',value:true};}
  ]){
    const copy=JSON.parse(JSON.stringify(ir));mutate(copy);assert.throws(()=>compileProgramIRV2(copy));
  }
});
