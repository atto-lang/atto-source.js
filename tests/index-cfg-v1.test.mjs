import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {indexCfgV1,indexFactsV1,indexCallGraphV1} from '../src/index-facts-v1.node.mjs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';

const chain='fnc increment(int input): int { return input + 1; }\nfnc twice(int input): int { return input + input; }\nfnc main(): int { return twice(increment(10)); }\n';
test('canonical CFG comes from checked program-v2 IR, not legacy wrap model',()=>{
  const before=compileAttoScalarV1(chain);
  const out=indexCfgV1(chain,'src/μ.atto');
  const doc=JSON.parse(out);
  assert.equal(doc.schema,'atto-index-scalar-cfg-v1');
  assert.equal(doc.source_sha256,createHash('sha256').update(chain).digest('hex'));
  assert.equal(doc.functions[0].blocks[0].ops[2].op,'CheckedAdd');
  const main=doc.functions.find(f=>f.name==='main').blocks[0];
  assert.deepEqual(main.ops.map(o=>o.op),['ConstantI64','Call','Call']);
  assert.deepEqual(main.ops[2].args,[1]);
  assert.equal(main.term.value,2);
  assert.equal(indexCfgV1(chain,'src/μ.atto'),out);
  assert.equal(compileAttoScalarV1(chain),before);
});
const operation=(op,a,b)=>op==='div_trunc'?'Integer.div_trunc('+a+', '+b+')':a+' '+op+' '+b;
test('checked arithmetic opcode identity and unsupported forms',()=>{
  for(const [operator,op] of [['+','CheckedAdd'],['-','CheckedSubtract'],['*','CheckedMultiply'],['div_trunc','CheckedDivide']]){
    const src='fnc main(): int { return '+operation(operator,'40','2')+'; }';
    assert.equal(JSON.parse(indexCfgV1(src,'main.atto')).functions[0].blocks[0].ops[2].op,op);
  }
  for(const source of ['fnc main(): int { return 5 % 2; }','fnc main(): int { return unknown(1); }',
    'fnc main(): int { const x = 4; return x; }'])
    assert.throws(()=>indexCfgV1(source,'main.atto'));
  for(const unit of ['../main.atto','src//main.atto'])assert.throws(()=>indexCfgV1(chain,unit));
});

test('canonical public main CFG matches actual checked ESM guest operations',async()=>{
  for(const [expr,op] of [['40 + 2','CheckedAdd'],['44 - 2','CheckedSubtract'],['6 * 7','CheckedMultiply'],['Integer.div_trunc(84, 2)','CheckedDivide']]){
    const source='pub fnc main(): int { return '+expr+'; }\n';
    const cfg=JSON.parse(indexCfgV1(source,'scalar.atto'));
    assert.equal(cfg.source_sha256,createHash('sha256').update(source).digest('hex'));
    const fn=cfg.functions.find(f=>f.name==='main');
    assert.deepEqual(fn.blocks[0].ops.map(x=>x.op),['ConstantI64','ConstantI64',op]);
    assert.deepEqual([fn.blocks[0].ops[2].left,fn.blocks[0].ops[2].right],[0,1]);
    assert.equal(fn.blocks[0].term.value,2);
    const esm=compileAttoScalarV1(source);
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
    assert.equal(ns.main(),42n);
    // Existing declaration and direct-call profiles are intentionally unchanged.
    assert.throws(()=>indexFactsV1(source,'scalar.atto'));
    assert.throws(()=>indexCallGraphV1(source,'scalar.atto'));
  }
});

test('public checked guest preserves intermediate overflow and divide-by-zero',async()=>{
  for(const [expr,op,diagnostic] of [
    ['(9223372036854775807 + 1) - 1','CheckedAdd',/ORES_I64_OVERFLOW/],
    ['Integer.div_trunc(42, 0)','CheckedDivide',/ORES_I64_DIVISION_BY_ZERO/]
  ]){
    const source='pub fnc main(): int { return '+expr+'; }\n';
    const cfg=JSON.parse(indexCfgV1(source,'failure.atto'));
    assert.ok(cfg.functions[0].blocks[0].ops.some(x=>x.op===op));
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileAttoScalarV1(source)));
    assert.throws(()=>ns.main(),diagnostic);
  }
});

test('public CFG admission remains closed root and scalar only',()=>{
  for(const source of ['pub fnc main(): int { return 5 % 2; }',
    'pub fnc main(): int { return missing(1); }',
    'pub fnc main(): int { const x = 4; return x; }'])
    assert.throws(()=>indexCfgV1(source,'main.atto'));
});

test('checked CFG and generated ESM agree with independent signed-i64 boundary oracle',async()=>{
  const min=-(1n<<63n),max=(1n<<63n)-1n;
  const points=[min,min+1n,-2n,-1n,0n,1n,2n,max-1n,max];
  // Spell MIN using valid representable operands. Do not assume that the
  // parser accepts a positive literal of magnitude 2^63.
  const literal=n=>n===min?'(-9223372036854775807 - 1)':String(n);
  const ops=[['+','CheckedAdd'],['-','CheckedSubtract'],['*','CheckedMultiply'],['div_trunc','CheckedDivide']];
  const results={success:0,overflow:0,zero:0};
  for(const [operator,opcode] of ops)for(const a of points)for(const b of points){
    const source='fnc calculate(int lhs, int rhs): int { return '+operation(operator,'lhs','rhs')+'; }\n'+
      'pub fnc main(): int { return calculate('+literal(a)+', '+literal(b)+'); }\n';
    const unit='boundary.atto';
    const wire=indexCfgV1(source,unit), cfg=JSON.parse(wire);
    assert.equal(cfg.schema,'atto-index-scalar-cfg-v1');
    assert.equal(cfg.producer,'atto-source.js');
    assert.equal(cfg.unit,unit);
    assert.equal(cfg.source_sha256,createHash('sha256').update(source).digest('hex'));
    const fn=cfg.functions.find(x=>x.name==='calculate');
    assert.ok(fn);
    assert.deepEqual(fn.params,['int','int']);
    assert.equal(fn.blocks.length,1);
    const block=fn.blocks[0];
    assert.deepEqual(block.ops,[
      {id:0,type:'int',op:'Argument',integer:'0'},
      {id:1,type:'int',op:'Argument',integer:'1'},
      {id:2,type:'int',op:opcode,left:0,right:1}
    ]);
    assert.deepEqual(block.term,{op:'return',value:2});
    const main=cfg.functions.find(x=>x.name==='main').blocks[0];
    const call=main.ops.at(-1);
    assert.equal(call.op,'Call');
    assert.equal(call.target,'calculate');
    assert.equal(call.args.length,2);
    assert.equal(main.term.value,call.id);
    // Independently reconstruct the literal arguments without invoking the
    // backend runtime or evaluating its emitted JavaScript.
    const values=new Map();
    for(const o of main.ops.slice(0,-1)){
      if(o.op==='ConstantI64')values.set(o.id,BigInt(o.integer));
      else{
        assert.equal(o.op,'CheckedSubtract');
        assert.ok(values.has(o.left)&&values.has(o.right));
        const value=values.get(o.left)-values.get(o.right);
        assert.ok(value>=min&&value<=max);
        values.set(o.id,value);
      }
    }
    assert.deepEqual(call.args.map(id=>values.get(id)),[a,b]);
    const esm=compileAttoScalarV1(source);
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));
    if(operator==='div_trunc'&&b===0n){
      assert.throws(()=>ns.main(),/ORES_I64_DIVISION_BY_ZERO/);results.zero++;
      continue;
    }
    const expected=operator==='+'?a+b:operator==='-'?a-b:operator==='*'?a*b:a/b;
    if(expected<min||expected>max){
      assert.throws(()=>ns.main(),/ORES_I64_OVERFLOW/);results.overflow++;
    }else{
      assert.equal(ns.main(),expected);results.success++;
    }
  }
  assert.deepEqual(results,{success:240,overflow:75,zero:9});
  console.log('INDEX_CFG_CHECKED_ESM_BOUNDARY '+JSON.stringify(results));
});

test('CFG operation order and native ESM preserve the first checked error',async()=>{
  for(const [expr,first,second,diagnostic] of [
    ['Integer.div_trunc(42, 0) + (9223372036854775807 + 1)','CheckedDivide','CheckedAdd',/ORES_I64_DIVISION_BY_ZERO/],
    ['(9223372036854775807 + 1) + Integer.div_trunc(42, 0)','CheckedAdd','CheckedDivide',/ORES_I64_OVERFLOW/]
  ]){
    const source='pub fnc main(): int { return '+expr+'; }\n';
    const cfg=JSON.parse(indexCfgV1(source,'first-error.atto'));
    const ops=cfg.functions.find(f=>f.name==='main').blocks[0].ops;
    const arithmetic=ops.filter(o=>o.op.startsWith('Checked'));
    assert.deepEqual(arithmetic.map(o=>o.op),[first,second,'CheckedAdd']);
    assert.deepEqual([arithmetic[2].left,arithmetic[2].right],[arithmetic[0].id,arithmetic[1].id]);
    const ns=await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(compileAttoScalarV1(source)));
    assert.throws(()=>ns.main(),diagnostic);
  }
});

test('CFG and declaration identity use the same lossless logical unit contract',()=>{
  const before=compileAttoScalarV1(chain);
  for(const unit of ['logical','main.ores','src/日本😀','src/a"b','src/é','src/e\u0301','x'.repeat(4096),'é'.repeat(600)]){
    const cfg=JSON.parse(indexCfgV1(chain,unit));
    const facts=JSON.parse(indexFactsV1(chain,unit).split('\n')[0]);
    assert.equal(cfg.unit,unit);assert.equal(facts.unit,unit);
    assert.equal(cfg.source_sha256,facts.source_sha256);
    assert.equal(indexCfgV1(chain,unit),indexCfgV1(chain,unit));
  }
  for(const unit of ['','/a','a/','a//b','a/./b','a/../b','a:b','a\\b','a\u0085b','a\uD800b']){
    assert.throws(()=>indexCfgV1(chain,unit));assert.throws(()=>indexFactsV1(chain,unit));
  }
  assert.throws(()=>indexCfgV1(chain,'x'.repeat(1048576)),/CFG output budget/);
  assert.equal(compileAttoScalarV1(chain),before);
});

test('CFG receipt budget includes exact escaped identity cost before projection',()=>{
  const limit=1048576;
  const before=compileAttoScalarV1(chain);
  const fixed=Buffer.byteLength(indexCfgV1(chain,'x'),'utf8')-1;
  assert.ok(fixed>0&&fixed<limit);
  const payload=limit-fixed;
  const keys=['x'.repeat(payload),'"'.repeat(Math.floor(payload/2))+'x'.repeat(payload%2)];
  for(const key of keys){
    const wire=indexCfgV1(chain,key);
    assert.equal(Buffer.byteLength(wire,'utf8'),limit);
    assert.equal(JSON.parse(wire).unit,key);
    assert.equal(indexCfgV1(chain,key),wire);
    assert.throws(()=>indexCfgV1(chain,key+'x'),/CFG output budget/);
  }
  for(const key of ['x'.repeat(limit+1),'é'.repeat(limit/2+1),'"'.repeat(limit/2)])
    assert.throws(()=>indexCfgV1(chain,key),/CFG output budget/);
  assert.equal(compileAttoScalarV1(chain),before);
  console.log('JS_CFG_RECEIPT_BOUNDARY_PASS exact=2 one_over=2 preflight=3');
});
