import test from 'node:test';
import assert from 'node:assert/strict';
import {compile,check,compileToIR,compileUntrusted,IncrementalSession} from '../src/compiler.mjs';

async function run(source) {
  const js=compile(source);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
  return guest.main();
}

test('only the annotated callable and its reachable callees must qualify',async()=>{
  const safe='@nocopy fnc keep(int x):int{return x;} pub fnc main():int{return keep(41)+1;}';
  assert.equal(await run(safe),42n);
  const session=new IncrementalSession();
  session.build(safe);
  const bad='@nocopy fnc wrapper(int x):int{return keep(mid(x));} '+
    'fnc keep(int x):int{return x;} fnc mid(int x):int{return leaf(x);} '+
    'fnc leaf(int x):int{return x+1;} pub fnc main():int{return wrapper(41);}';
  for(const entry of [check,compile,compileToIR,compileUntrusted,s=>session.build(s)])
    assert.throws(()=>entry(bad),/E_NOCOPY: .*wrapper -> mid -> leaf/);
  assert.equal(session.build(safe).emitted,0);
  assert.throws(()=>compile(safe.replace('pub fnc','@nocopy pub fnc')),/E_NOCOPY/);
});

test('all four-function acyclic call graphs agree with independent reachability',()=>{
  // A node may have any subset of higher-index callees as nested arguments.
  for(let edges=0;edges<64;edges++) for(let root=0;root<4;root++) for(let bad=0;bad<4;bad++){
    let bit=0, source='';
    const reachable=new Set([root]);
    for(let i=0;i<4;i++){
      let expr='x';
      for(let j=i+1;j<4;j++) if(edges & (1<<bit++)){
        expr='f'+j+'('+expr+')';
        if(reachable.has(i)) reachable.add(j);
      }
      source+=(i===root?'@nocopy ':'')+'fnc f'+i+'(int x):int{return '+expr+(i===bad?'+1':'')+';} ';
    }
    source+='pub fnc main():int{return f0(41);}';
    if(reachable.has(bad)) assert.throws(()=>check(source),/E_NOCOPY/);
    else assert.equal(check(source),true);
  }
});

const decl='define newtype Port(i64) where value gte 1 and value lte 3; end ';
const use=n=>'fnc main() -> i64 { val i64 v = choose('+n+'); val i64 alias = v; '+
  'return match Port.try_from(alias) over on Ok(p) -> p.to_base(), on Err(_) -> -1, end; }';
test('range summaries include every return and preserve checks for unknowns',async()=>{
  for(const other of ['1','3','0','4','x']) for(const n of [0,2,4]){
    const source=decl+'fnc choose(i64 x) -> i64 { if x gte 1 and x lte 3 then return x; else return '+other+'; fi } '+use(n);
    const y=n===2||other==='x'?n:Number(other);
    assert.equal(await run(source),y>=1&&y<=3?BigInt(y):-1n);
    assert.equal(compile(source).includes('error:"RangeError"'),!['1','3'].includes(other));
  }
});
test('match joins include Err and retain conservative transitive Result effects',async()=>{
  const select='fnc choose(i64 x) -> i64 { return match Port.try_from(x) over on Ok(p) -> p.to_base(), on Err(_) -> 2, end; } ';
  const src=decl+select+use(0);
  assert.equal(await run(src),2n);
  assert.equal(compile(src).split('error:"RangeError"').length-1,1);
  const invalid=src.replace('-> 2,','-> 0,');
  assert.equal(await run(invalid),-1n);
  assert.equal(compile(invalid).split('error:"RangeError"').length-1,2);
  const helper='fnc relay(i64 x) -> i64 { return choose(x); } ';
  const main='fnc main() -> i64 { return relay(0); }';
  assert.throws(()=>check(decl+select+helper+'@nocopy '+main),/E_NOCOPY/);
  const pure=decl+select+'@nocopy fnc read(Port p) -> i64 { return p.to_base(); } '+
    '@nocopy fnc main() -> i64 { return read(Port.from_const(3)); }';
  assert.equal(await run(pure),3n);
  assert.throws(()=>check(pure.replace('@nocopy','@nocopy @nocopy')),/E_ANNOTATION/);
  assert.throws(()=>check(pure.replace('@nocopy','@nocopy @noalloc')),/E_NOALLOC/);
});
