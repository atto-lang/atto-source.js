import test from 'node:test';
import assert from 'node:assert/strict';
import {indexCfgV1} from '../src/index-facts-v1.node.mjs';
import {compileProgramV2} from '../src/program-v2.mjs';
test('nested conditional receipts preserve lazy typed join and actual guest',async()=>{
  let cases=0;
  for(const a of [false,true])for(const inner of [false,true])for(const x of [7,42])for(const y of [9,42]){
    const src='pub fnc main():int{return '+a+' ? ('+inner+' ? '+x+' : '+y+') : 17;}';
    const before=compileProgramV2(src),raw=indexCfgV1(src,'logical'),f=JSON.parse(raw).functions[0];
    assert.equal(raw,indexCfgV1(src,'logical'));
    assert.equal(before,compileProgramV2(src));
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
  const lazy='pub fnc main():int{return true ? 42 : Integer.div_trunc(42, 0);}';
  const cfg=JSON.parse(indexCfgV1(lazy,'logical')).functions[0];
  assert.ok(cfg.blocks.some(b=>b.ops.some(o=>o.op==='CheckedDivide')));
  assert.ok(!cfg.blocks[0].ops.some(o=>o.op==='CheckedDivide'));
  assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileProgramV2(lazy)))).main(),42n);
  console.log('JS_TYPED_CFG_BRANCH_PASS cases=16 lazy=1');
});

test('canonical prefix conditional shares checked lazy ternary semantics',async()=>{
  for(const flag of [true,false]){
    const source='fnc pick(bool enabled,int a,int b):int{return if enabled then a else b fi;} pub fnc main():int{return pick('+flag+',42,7);}';
    const alternate=source.replace('if enabled then a else b fi','enabled ? a : b');
    const guest=compileProgramV2(source);
    assert.equal(guest,compileProgramV2(alternate));
    assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(guest))).main(),flag?42n:7n);
    const raw=indexCfgV1(source,'src/branch.atto');
    assert.equal(raw,indexCfgV1(source,'src/branch.atto'));
    const cfg=JSON.parse(raw),pick=cfg.functions.find(f=>f.name==='pick');
    assert.ok(pick.blocks.some(b=>b.term.op==='branch'));
    assert.ok(pick.blocks.some(b=>b.params.length>0));
  }
  const nested='pub fnc main():int{return if true then (if false then 1 else 42 fi) else 9 fi;}';
  assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileProgramV2(nested)))).main(),42n);
  const lazy='pub fnc main():int{return if true then 42 else Integer.div_trunc(42, 0) fi;}';
  assert.equal((await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileProgramV2(lazy)))).main(),42n);
  for(const src of [
    'fnc main():int{return if true then 42 else 7;}',
    'fnc main():int{return if true then 42 fi;}',
    'fnc main():int{return if 1 then 42 else 7 fi;}',
    'fnc main():int{return if true then 42 else false fi;}',
    'fnc main():int{return if true then 42 else missing fi;}'
  ]) {
    assert.throws(()=>compileProgramV2(src),undefined,src);
    assert.throws(()=>indexCfgV1(src,'src/invalid.atto'),undefined,src);
  }
});
