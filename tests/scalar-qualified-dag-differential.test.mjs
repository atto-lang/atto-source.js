import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../src/compiler.mjs';
import {describeQualifiedScalarSource as describe,planScalarSourceChanges as plan} from '../src/scalar-incremental-plan.mjs';

const names=['a','b','c'];
const pairs=names.flatMap(a=>names.filter(b=>b!==a).map(b=>[a,b]));
const permutations=[['a','b','c'],['a','c','b'],['b','a','c'],['b','c','a'],['c','a','b'],['c','b','a']];
const owner='workspace:shop',file='src/main.atto';

function graph(mask){
  return Object.fromEntries(names.map(n=>[n,pairs.filter(([a],i)=>a===n&&(mask&(1<<i))).map(([,b])=>b)]));
}
function source(g,order,edited=null){
  return order.map(n=>'fnc '+n+'():int{return '+[n===edited?'2':'1',...g[n].map(d=>d+'()')].join('+')+';}').join(' ')
    +' pub fnc main():int{return a()+b()+c();}';
}
function expectedValue(g,edited){
  const value=n=>(n===edited?2n:1n)+g[n].reduce((sum,d)=>sum+value(d),0n);
  return names.reduce((sum,n)=>sum+value(n),0n);
}
function reverseClosure(g,edited){
  const dirty=new Set([edited]);
  for(;;){
    const before=dirty.size;
    for(const n of names)if(g[n].some(d=>dirty.has(d)))dirty.add(n);
    if(dirty.size===before)break;
  }
  return [...dirty,'main'].sort();
}
async function run(src){
  const code=compile(src);
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
}

test('all three-declaration DAGs: canonical identities, edit impact and generated ESM',async()=>{
  let graphs=0,reorders=0,edits=0,guests=0;
  for(let mask=0;mask<64;mask++){
    const g=graph(mask);
    if(!permutations.some(order=>names.every(n=>g[n].every(d=>order.indexOf(d)<order.indexOf(n)))))continue;
    graphs++;
    const initial=source(g,names);
    const first=describe(initial,owner,file);
    const ids=new Map(first.declarations.map(d=>[d.name,d.id]));
    assert.equal(ids.size,4);
    for(const row of first.declarations){
      const expected=row.name==='main'?names:g[row.name];
      assert.deepEqual(row.dependencies,expected.map(n=>ids.get(n)).sort());
    }
    assert.equal(await run(initial),expectedValue(g,null));guests++;
    for(const order of permutations){
      const reordered=source(g,order);
      assert.deepEqual(describe(reordered,owner,file),first);
      const change=plan(initial,reordered);
      assert.deepEqual(change.behaviorImpact,[]);
      assert.deepEqual(change.interfaceImpact,[]);
      reorders++;
      for(const edited of names){
        const changed=source(g,order,edited);
        const diff=plan(initial,changed);
        assert.deepEqual(diff.bodyChanged,[edited]);
        assert.deepEqual(diff.interfaceImpact,[]);
        assert.deepEqual(diff.behaviorImpact,reverseClosure(g,edited));
        const next=describe(changed,owner,file);
        assert.deepEqual(next.declarations.map(d=>[d.name,d.id]),first.declarations.map(d=>[d.name,d.id]));
        assert.equal(await run(changed),expectedValue(g,edited));guests++;
        edits++;
      }
    }
  }
  assert.deepEqual([graphs,reorders,edits,guests],[25,150,450,475]);
  console.log('JS_INCREMENTAL_DAG graphs='+graphs+' reorders='+reorders+' edits='+edits+' guest_checks='+guests);
});
