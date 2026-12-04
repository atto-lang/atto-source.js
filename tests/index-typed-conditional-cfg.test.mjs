import test from 'node:test';
import assert from 'node:assert/strict';
import {indexCfgV1} from '../src/index-facts-v1.node.mjs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';
test('nested conditional receipts preserve lazy typed join and actual guest',async()=>{
  let cases=0;
  for(const a of [false,true])for(const inner of [false,true])for(const x of [7,42])for(const y of [9,42]){
    const src='pub fnc main():int{return '+a+' ? ('+inner+' ? '+x+' : '+y+') : 17;}';
    const before=compileAttoScalarV1(src),raw=indexCfgV1(src,'logical'),f=JSON.parse(raw).functions[0];
    assert.equal(raw,indexCfgV1(src,'logical'));
    assert.equal(before,compileAttoScalarV1(src));
    const blocks=new Map(f.blocks.map(b=>[b.id,b])),values=new Map();
    let id=f.entry,incoming=[],fuel=20;
    while(true){
      assert.ok(fuel-->0);const b=blocks.get(id);
      b.params.forEach((p,i)=>values.set(p.id,incoming[i]));
      for(const o of b.ops){assert.ok(!values.has(o.id));values.set(o.id,o.op==='ConstantBool'?o.boolean:BigInt(o.integer));}
      const t=b.term;
      if(t.op==='return'){assert.equal(values.get(t.value),BigInt(a?(inner?x:y):17));break;}
      const e=t.op==='jump'?t.edge:values.get(t.condition)?t.yes:t.no;
      incoming=e.args.map(x=>values.get(x));id=e.target;
    }
    const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(before));
    assert.equal(guest.main(),BigInt(a?(inner?x:y):17));cases++;
  }
  assert.equal(cases,16);
  const lazy='pub fnc main():int{return true ? 42 : 42/0;}';
  const cfg=JSON.parse(indexCfgV1(lazy,'logical')).functions[0];
  assert.ok(cfg.blocks.some(b=>b.ops.some(o=>o.op==='CheckedDivide')));
  assert.ok(!cfg.blocks[0].ops.some(o=>o.op==='CheckedDivide'));
  assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileAttoScalarV1(lazy)))).main(),42n);
  console.log('JS_TYPED_CFG_BRANCH_PASS cases=16 lazy=1');
});
