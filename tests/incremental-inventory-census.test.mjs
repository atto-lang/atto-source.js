import test from 'node:test';
import assert from 'node:assert/strict';
import {compile, IncrementalSession} from '../src/compiler.mjs';

// Shared three-name DAG inventory census: common-source #316, Rust #1667.
// This exercises the independent JS compiler and real ESM guest output.
const names=['a','b','c'];
const edges=names.flatMap((_,i)=>names.flatMap((_,j)=>i===j?[]:[[i,j]]));
const bit=(m,i)=>(m & (1<<i))!==0;
const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
const inventories=[];
for(let p=0;p<8;p++) for(let g=0;g<64;g++){
  if(edges.some(([a,b],i)=>bit(g,i)&&(!bit(p,a)||!bit(p,b)))) continue;
  if(orders.some(rank=>edges.every(([a,b],i)=>!bit(g,i)||rank[a]<rank[b])))
    inventories.push({p,g});
}
const children=(g,i)=>edges.filter(([a],k)=>a===i&&bit(g,k)).map(([,b])=>b);
function source({p,g}){
  const present=names.map((_,i)=>i).filter(i=>bit(p,i));
  const decls=present.map(i=>'fnc '+names[i]+'():int{return '+[String(i+1),...children(g,i).map(j=>names[j]+'()')].join('+')+';}');
  return [...decls,'pub fnc main():int{return '+['0',...present.map(i=>names[i]+'()')].join('+')+';}'].join(' ');
}
function oracle({p,g}){
  const value=i=>BigInt(i+1)+children(g,i).reduce((sum,j)=>sum+value(j),0n);
  return names.reduce((sum,_,i)=>sum+(bit(p,i)?value(i):0n),0n);
}
async function run(code){
  return (await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))).main();
}
for(const relocatable of [false,true]){
  test('inventory insertion/deletion actual ESM parity: relocatable='+relocatable,async()=>{
    assert.equal(inventories.length,38);
    let transitions=0;
    for(const old of inventories) for(const next of inventories){
      const edited=old.p^next.p;
      if(!edited||(edited&(edited-1))) continue;
      const common=old.p&next.p;
      if(edges.some(([a,b],i)=>bit(common,a)&&bit(common,b)&&bit(old.g^next.g,i))) continue;
      transitions++;
      const session=new IncrementalSession();
      const before=source(old), after=source(next);
      const baseline=session.build(before,{relocatable});
      assert.equal(baseline.code,compile(before));
      assert.equal(await run(baseline.code),oracle(old));
      const warm=session.build(after,{relocatable});
      const cold=new IncrementalSession().build(after,{cold:true,relocatable});
      assert.equal(warm.code,cold.code);
      assert.equal(warm.code,compile(after));
      assert.equal(await run(warm.code),oracle(next));
      assert.equal(await run(cold.code),oracle(next));
      // Missing declaration must fail without poisoning the committed build.
      assert.throws(()=>session.build(after.replace('return 0','return missing_inventory_provider()+0'),{relocatable}));
      const retry=session.build(after,{relocatable});
      assert.equal(retry.code,warm.code);
      assert.equal(retry.emitted,0);
      assert.equal(retry.reused,1+names.filter((_,i)=>bit(next.p,i)).length);
      const restored=session.build(before,{relocatable});
      assert.equal(restored.code,baseline.code);
      assert.equal(await run(restored.code),oracle(old));
    }
    assert.equal(transitions,192);
  });
}
