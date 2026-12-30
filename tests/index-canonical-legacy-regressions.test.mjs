// Unique #375 regressions ported to canonical checked program-v2.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {indexFactsV1,indexCfgV1} from '../src/index-facts-v1.node.mjs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
test('facts and CFG retain exact LF byte identity',()=>{
  for(const [src,lines] of [
    ['fnc main():int{\rreturn 42;\r}\r',1],
    ['fnc main():int{\r\nreturn 42;\r\n}\r\n',3],
    ['fnc main():int{\nreturn 42;\n}',3],
  ]){
    const unit='logical/日本😀';
    const header=JSON.parse(indexFactsV1(src,unit).split('\n')[0]);
    const cfg=JSON.parse(indexCfgV1(src,unit));
    assert.equal(header.lines,lines);
    assert.equal(header.source_sha256,hash(src));
    assert.equal(cfg.source_sha256,hash(src));
    assert.equal(header.unit,unit);
    assert.equal(cfg.unit,unit);
  }
});
test('three ordered parameter identities survive checked CFG and facts projection',()=>{
  const src='fnc f(int a,int b,int c):int{return a-b+c;}\nfnc main():int{return f(40,7,9);}\n';
  const unit='logical';
  const rows=indexFactsV1(src,unit).trimEnd().split('\n').map(JSON.parse);
  assert.deepEqual(rows.filter(r=>r.kind==='binding'&&r.fn==='f/3'&&r.role==='param')
    .map(r=>[r.name,r.param_index]),[['a',0],['b',1],['c',2]]);
  const cfg=JSON.parse(indexCfgV1(src,unit));
  const f=cfg.functions.find(f=>f.name==='f');
  assert.deepEqual(f.blocks[0].ops.filter(o=>o.op==='Argument').map(o=>o.integer),['0','1','2']);
  const m=cfg.functions.find(f=>f.name==='main');
  assert.equal(m.blocks[0].ops.find(o=>o.op==='Call').args.length,3);
});
test('243 small signed arithmetic cases agree with CFG and emitted ESM',async()=>{
  let count=0;
  for(let a=-4;a<=4;a++)for(let b=-4;b<=4;b++)for(const operator of ['+','-','*']){
    const src='pub fnc main(): int { return ('+a+') '+operator+' ('+b+'); }';
    const ordinary=compileAttoScalarV1(src);
    const cfg=JSON.parse(indexCfgV1(src,'logical'));
    assert.equal(cfg.source_sha256,hash(src));
    const block=cfg.functions[0].blocks[0],values=new Map();
    for(const o of block.ops){
      assert.ok(!values.has(o.id));
      if(o.op==='ConstantI64')values.set(o.id,BigInt(o.integer));
      else{
        assert.ok(values.has(o.left)&&values.has(o.right));
        const x=values.get(o.left),y=values.get(o.right);
        const ops={CheckedAdd:()=>x+y,CheckedSubtract:()=>x-y,CheckedMultiply:()=>x*y};
        assert.ok(Object.hasOwn(ops,o.op));
        values.set(o.id,ops[o.op]());
      }
    }
    const x=BigInt(a),y=BigInt(b);
    const expected=operator==='+'?x+y:operator==='-'?x-y:x*y;
    assert.equal(values.get(block.term.value),expected);
    assert.equal(compileAttoScalarV1(src),ordinary);
    const guest=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(ordinary));
    assert.equal(guest.main(),expected);
    count++;
  }
  assert.equal(count,243);
  console.log('CANONICAL_CFG_LEGACY_PORT_CASES='+count);
});
