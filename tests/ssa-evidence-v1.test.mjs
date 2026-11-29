import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compile} from '../src/compiler.mjs';
import {ssaEvidenceV1} from '../src/ssa-evidence-v1.node.mjs';

const chain='fnc increment(int input): int { return input + 1; }\nfnc twice(int input): int { return input + input; }\nfnc main(): int { return twice(increment(10)); }\n';
test('checked IR produces typed SSA and ordered nested call occurrences',()=>{
  const before=compile(chain);
  const text=ssaEvidenceV1(chain,'src/μ.atto');
  const d=JSON.parse(text);
  assert.equal(d.schema,'atto-ssa-evidence-v1');
  assert.equal(d.unit,'src/μ.atto');
  assert.equal(d.source_sha256,'0f1e58f6498709a43f27e086211ab9cf9290ea8b01ec2c7678326669c1472ea6');
  assert.deepEqual(d.functions.map(f=>f.id),['increment/1','twice/1','main/0']);
  const main=d.functions[2].blocks[0];
  const calls=main.ops.filter(o=>o.op==='call');
  assert.deepEqual(calls.map(o=>o.callee),['increment/1','twice/1']);
  assert.deepEqual(calls[1].args,[calls[0].id]);
  assert.equal(main.term.value,calls[1].id);
  assert.equal(ssaEvidenceV1(chain,'src/μ.atto'),text);
  assert.equal(compile(chain),before);
});
test('243 independent arithmetic results agree with emitted straight-line definitions',()=>{
  for(let a=-4;a<=4;a++)for(let b=-4;b<=4;b++)for(const operator of ['+','-','*']){
    const src='fnc main(): int { return ('+a+') '+operator+' ('+b+'); }';
    const d=JSON.parse(ssaEvidenceV1(src,'main.atto'));
    assert.equal(d.source_sha256,createHash('sha256').update(src).digest('hex'));
    const block=d.functions[0].blocks[0],values=new Map();
    for(const o of block.ops){
      assert.ok(!values.has(o.id));
      if(o.op==='const')values.set(o.id,BigInt(o.value));
      else {
        const [x,y]=o.args.map(id=>values.get(id));
        assert.ok(x!==undefined&&y!==undefined);
        assert.ok(['add','sub','mul'].includes(o.op));
        values.set(o.id,o.op==='add'?x+y:o.op==='sub'?x-y:x*y);
      }
    }
    const x=BigInt(a),y=BigInt(b);
    assert.equal(values.get(block.term.value),operator==='+'?x+y:operator==='-'?x-y:x*y);
  }
});
test('unsupported operators and source identities fail closed',()=>{
  for(const [source,unit] of [
    ['fnc main(): int { return 5 % 2; }','main.atto'],
    [chain,'../x.atto'],['\uFEFF'+chain,'main.atto'],
    ['fnc main():int{return missing(1);}','main.atto']
  ])assert.throws(()=>ssaEvidenceV1(source,unit));
});
