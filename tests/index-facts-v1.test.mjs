import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {indexFactsV1,indexCallGraphV1} from '../src/index-facts-v1.node.mjs';
import {compileAttoScalarV1} from '../src/program-v2.mjs';
const source='fnc increment(int input): int { return input + 1; }\nfnc twice(int input): int { return input + input; }\nfnc main(): int { return twice(increment(10)); }\n';
test('actual scalar compiler: common declaration corpus and exact byte identity',()=>{
  const before=compileAttoScalarV1(source);
  const text=indexFactsV1(source,'src/scalar_chain.atto');
  const [header,...rows]=text.trim().split('\n').map(JSON.parse);
  assert.equal(header.source_sha256,createHash('sha256').update(source).digest('hex'));
  assert.equal(header.compiler,'atto-source.js');
  assert.equal(header.unit,'src/scalar_chain.atto');
  assert.deepEqual(rows.filter(r=>r.kind==='function').map(r=>[r.id,r.ret,r.arity]),[
    ['increment/1','int',1],['twice/1','int',1],['main/0','int',0]]);
  assert.deepEqual(rows.filter(r=>r.kind==='binding').map(r=>[r.id,r.param_index,r.type]),[
    ['increment/1#input@0',0,'int'],['twice/1#input@0',0,'int']]);
  assert.ok(rows.filter(r=>r.kind==='function').every(r=>r.coverage==='partial'&&r.gaps.length&&r.line===0));
  assert.ok(rows.every(r=>['function','binding','ref','flow','call'].includes(r.kind)));
  assert.ok(rows.find(r=>r.kind==='function'&&r.id==='main/0').gaps.includes('body-not-exported'));
  assert.ok(rows.find(r=>r.kind==='function'&&r.id==='increment/1').gaps.includes('body-profile-limited'));
  assert.equal(indexFactsV1(source,'src/scalar_chain.atto'),text);
  assert.equal(compileAttoScalarV1(source),before);
});
test('reject invalid profile, source and unit identities',()=>{
  for(const unit of ['../x.atto','/x.atto','src//x.atto','src/a::b.atto','src\\x.atto'])
    assert.throws(()=>indexFactsV1(source,unit));
  for(const code of ['\uFEFF'+source,source+'\0','fnc main(): int { return missing; }',
    'fnc main(bool b): bool { return b; }'])
    assert.throws(()=>indexFactsV1(code,'x.atto'));
});
test('host CLI emits exact JSONL or no stdout on rejection',()=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-index-js-'));
  try{
    const path=join(dir,'x.atto');writeFileSync(path,source);
    const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
    const run=(...args)=>spawnSync(process.execPath,[cli,'--index-facts-v1',...args],{encoding:'utf8',timeout:30000});
    const good=run(path,'src/scalar_chain.atto');
    assert.equal(good.status,0,good.stderr);
    assert.equal(good.stdout,indexFactsV1(source,'src/scalar_chain.atto'));
    for(const bad of [run(path,'../x.atto'),run(path,'x.atto','--out=x')]){
      assert.notEqual(bad.status,0);assert.equal(bad.stdout,'');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('logical unit Unicode and canonical non-filename identity match Rust admission',()=>{
  for(const unit of ['src/é.atto','src/漢字.atto','src/🙂.atto','src/a"b.atto','src/a b.atto','logical','x.ores','é'.repeat(510)+'.atto']){
    const head=JSON.parse(indexFactsV1(source,unit).split('\n')[0]);
    assert.equal(head.unit,unit);
  }
  assert.doesNotThrow(()=>indexFactsV1(source,'é'.repeat(509)+'a.atto'));
  for(const unit of ['\ud800.atto','src/\u0085x.atto','x.atto\n'])
    assert.throws(()=>indexFactsV1(source,unit));
});

test('exhaustive UTF-8 logical unit oracle is a mandatory test',()=>{
  const model=fileURLToPath(new URL('../src/index-unit-path-model.mjs',import.meta.url));
  const result=spawnSync(process.execPath,[model],{encoding:'utf8',timeout:60000});
  assert.equal(result.status,0,result.stderr);
  const evidence=JSON.parse(result.stdout);
  assert.equal(evidence.cases,1118577);
  assert.equal(evidence.assertions,1118578);
  assert.ok(evidence.suffixOrBudgetMisses>0);
});

test('portable scalar declaration name bounds',()=>{
  for(const n of [1,128]){
    const name='a'.repeat(n);
    const code='fnc '+name+'(int x): int { return x; } fnc main(): int { return '+name+'(42); }';
    const rows=indexFactsV1(code,'main.atto').trim().split('\n').map(JSON.parse);
    assert.ok(rows.some(r=>r.kind==='function'&&r.qname===name));
  }
  const name='a'.repeat(129);
  const code='fnc '+name+'(int x): int { return x; } fnc main(): int { return '+name+'(42); }';
  assert.throws(()=>indexFactsV1(code,'main.atto'));
});

test('quartet int_order fixture preserves parameter ordinal and ordinary emission',()=>{
  // Exact same source bytes as atto-index.rs #37. Distinct argument values
  // and a noncommutative expression prevent order-neutral fixture drift.
  const code='fnc choose(int first, int second): int { return first - second; }\nfnc main(): int { return choose(42, 21); }\n';
  const before=compileAttoScalarV1(code);
  const [header,...rows]=indexFactsV1(code,'src/int_order.atto').trim().split('\n').map(JSON.parse);
  assert.equal(header.unit,'src/int_order.atto');
  assert.equal(header.source_sha256,createHash('sha256').update(code).digest('hex'));
  const functions=rows.filter(r=>r.kind==='function').map(r=>[r.id,r.qname,r.arity,r.owner,r.ret,r.suspends]);
  assert.deepEqual(functions,[
    ['choose/2','choose',2,'top','int',false],
    ['main/0','main',0,'top','int',false]
  ]);
  const parameters=rows.filter(r=>r.kind==='binding').map(r=>[r.id,r.fn,r.name,r.type,r.param_index,r.mutable]);
  assert.deepEqual(parameters,[
    ['choose/2#first@0','choose/2','first','int',0,false],
    ['choose/2#second@0','choose/2','second','int',1,false]
  ]);
  assert.ok(rows.filter(r=>r.kind==='function').every(r=>r.coverage==='partial'&&r.rejected===null));
  assert.equal(compileAttoScalarV1(code),before);
});

test('actual checked call graph: distinct edges, nested calls and dormant helpers',()=>{
  const fixtures=[
    [source,['increment/1','main/0','twice/1'],[['main/0','increment/1'],['main/0','twice/1']]],
    ['fnc twice(int x): int { return x + x; } fnc dormant(int x): int { return twice(x); } fnc main(): int { return twice(3) + twice(4); }',
     ['dormant/1','main/0','twice/1'],[['dormant/1','twice/1'],['main/0','twice/1']]],
    ['fnc main(): int { return 42; }',['main/0'],[]]
  ];
  for(const [code,nodes,edges] of fixtures){
    const before=compileAttoScalarV1(code),facts=indexFactsV1(code,'logical/日本😀');
    const raw=indexCallGraphV1(code,'logical/日本😀'),doc=JSON.parse(raw);
    assert.equal(doc.schema,'atto-index-checked-direct-calls-v1');
    assert.equal(doc.producer,'atto-source.js');
    assert.equal(doc.unit,'logical/日本😀');
    assert.equal(doc.source_sha256,createHash('sha256').update(code).digest('hex'));
    assert.equal(doc.dependency_complete,false);
    assert.deepEqual(doc.declarations,nodes);
    assert.deepEqual(doc.direct_calls,edges);
    assert.equal(indexCallGraphV1(code,'logical/日本😀'),raw);
    assert.equal(indexFactsV1(code,'logical/日本😀'),facts);
    assert.equal(compileAttoScalarV1(code),before);
  }
  for(const bad of ['fnc main(): int { return missing(1); }',
    'fnc main(): int { return absent; }','\uFEFF'+source])
    assert.throws(()=>indexCallGraphV1(bad,'logical'));
  assert.throws(()=>indexCallGraphV1(source,'../bad'));
});
test('checked call graph CLI fails closed before publication',()=>{
  const dir=mkdtempSync(join(tmpdir(),'atto-call-graph-'));
  try{
    const path=join(dir,'x.atto');writeFileSync(path,source);
    const cli=fileURLToPath(new URL('../bin/oreslang-jsc.mjs',import.meta.url));
    const run=(...args)=>spawnSync(process.execPath,[cli,'--index-call-graph-v1',...args],{encoding:'utf8',timeout:30000});
    const good=run(path,'logical/日本😀');
    assert.equal(good.status,0,good.stderr);
    assert.deepEqual(JSON.parse(good.stdout),JSON.parse(indexCallGraphV1(source,'logical/日本😀')));
    for(const bad of [run(path,'../x'),run(path,'logical','extra')]){
      assert.notEqual(bad.status,0);assert.equal(bad.stdout,'');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('checked direct calls preserve argument order, repeated reads and return lineage',()=>{
  const code='fnc subtract(int a, int b): int { return a - b; }\nfnc relay(int x, int y): int { return subtract(y, x + y + x); }\nfnc main(): int { return relay(3, 8); }\n';
  const ordinary=compileAttoScalarV1(code);
  const rows=indexFactsV1(code,'body.atto').trim().split('\n').map(JSON.parse);
  const call=rows.find(r=>r.kind==='call'&&r.fn==='relay/2');
  assert.equal(call.callee,'subtract/2');
  assert.equal(call.certainty,'EXACT');
  assert.deepEqual(call.args,[{reads:['relay/2#y@0'],direct:true},
    {reads:['relay/2#x@0','relay/2#y@0'],direct:false}]);
  assert.deepEqual(rows.filter(r=>r.kind==='flow'&&r.fn==='relay/2').map(r=>[r.dst,r.src,r.rel]),[
    ['subtract/2#param0','relay/2#y@0','PASSED_AS'],
    ['subtract/2#param1','relay/2#x@0','PASSED_DERIVED'],
    ['subtract/2#param1','relay/2#y@0','PASSED_DERIVED'],
    ['relay/2#return','subtract/2#return','RETURNED_FROM']]);
  assert.equal(rows.filter(r=>r.kind==='ref'&&r.fn==='relay/2').length,4);
  assert.equal(compileAttoScalarV1(code),ordinary);
});
test('unsupported nested call does not leak prior provisional reads',()=>{
  const code='fnc f(int a,int b):int{return a-b;} fnc g(int x):int{return f(x,f(x,1));} fnc main():int{return g(4);}';
  const rows=indexFactsV1(code,'body.atto').trim().split('\n').map(JSON.parse);
  assert.ok(rows.find(r=>r.kind==='function'&&r.id==='g/1').gaps.includes('body-not-exported'));
  assert.ok(rows.filter(r=>r.fn==='g/1').every(r=>r.kind==='binding'));
});

test('bounded independent scalar-body multiset oracle and negative mutations',()=>{
  const path=fileURLToPath(new URL('./index-scalar-body-model.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[path],{encoding:'utf8',timeout:60000});
  assert.equal(run.status,0,run.stderr);
  const report=JSON.parse(run.stdout);
  assert.deepEqual([report.bodies,report.calls,report.denials],[2703,900,90]);
  assert.equal(Object.keys(report.mutations).length,5);
  assert.ok(Object.values(report.mutations).every(n=>n>0));
});

test('retained immutable source locals: exact binding, read/write and return lineage',()=>{
  const code='fnc main(): int { val int x = 10; val int y = x + x; return y; }';
  const ordinary=compileAttoScalarV1(code);
  const rows=indexFactsV1(code,'logical').trim().split('\n').map(JSON.parse);
  const x='main/0#x@0',y='main/0#y@0';
  assert.deepEqual(rows.filter(r=>r.kind==='binding').map(r=>[r.id,r.role,r.mutable,r.param_index]),[[x,'local',false,null],[y,'local',false,null]]);
  assert.deepEqual(rows.filter(r=>r.kind==='ref').map(r=>[r.binding,r.access]),[[x,'write'],[x,'read'],[x,'read'],[y,'write'],[y,'read']]);
  assert.deepEqual(rows.filter(r=>r.kind==='flow').map(r=>[r.dst,r.src,r.rel]),[[y,x,'DERIVED_FROM'],['main/0#return',y,'COPIED_FROM']]);
  assert.equal(compileAttoScalarV1(code),ordinary);
  assert.deepEqual(JSON.parse(indexCallGraphV1(code,'logical')).direct_calls,[]);
});
test('unsupported nested local initializer does not publish prefix',()=>{
  const code='fnc f(int x):int{return x;} fnc main():int{val int x=1;val int y=f(f(x));return y;}';
  const rows=indexFactsV1(code,'logical').trim().split('\n').map(JSON.parse);
  assert.ok(rows.find(r=>r.kind==='function'&&r.id==='main/0').gaps.includes('body-not-exported'));
  assert.ok(rows.filter(r=>r.fn==='main/0').length===0);
});

test('independent bounded lexical-slot model is mandatory',()=>{
  const path=fileURLToPath(new URL('./index-local-body-model.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[path],{encoding:'utf8',timeout:60000});
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),{worlds:140608,accepted:21840,denied:118768,metadataDenials:7,duplicateReads:10488});
});
test('inferred immutable locals, call results, and checked mutable declarations',()=>{
  const cases=[
    ['fnc main():int { val x = 3; return x; }',true],
    ['fnc main():int { let int x = 3; return x; }',true],
    ['fnc helper(int z):int{return z+1;} fnc main():int{val int x=3;val int y=helper(x);return y;}',true]
  ];
  for(const [code,accepted] of cases){
    const ordinary=compileAttoScalarV1(code);
    const rows=indexFactsV1(code,'logical').trim().split('\n').map(JSON.parse);
    const body=rows.filter(r=>r.fn==='main/0');
    assert.equal(body.length>0,accepted);
    if(code.includes('helper')){
      const returned=body.find(r=>r.rel==='RETURNED_FROM');
      assert.deepEqual([returned.dst,returned.src],['main/0#y@0','helper/1#return']);
      assert.deepEqual(JSON.parse(indexCallGraphV1(code,'logical')).direct_calls,[['main/0','helper/1']]);
    }
    assert.equal(compileAttoScalarV1(code),ordinary);
  }
});

test('body sidecar refuses unproven argument ordering metadata atomically',async()=>{
  const {projectBody}=await import('../src/index-scalar-body-v1.mjs');
  const functions=[{name:'target',params:['a','b']},{name:'relay',params:['x','y']}];
  const args=[{kind:'param',index:0},{kind:'param',index:1}];
  for(const metadata of [{paramOrder:[1,0]},{argOrder:[1,0]},{paramOrder:[]},{argOrder:null}]){
    const body={kind:'call',target:0,args,...metadata};
    assert.equal(projectBody({...functions[1],body},functions),null);
  }
});

test('checked scalar mutable local versions retain source binding identity',()=>{
  const fixtures=[
    ['fnc main(): int { let int x = 10; set x <- x + x; return x; }',
     [['x',true]], [['x','write'],['x','read'],['x','read'],['x','write'],['x','read']],
     [['x','x','DERIVED_FROM'],['return','x','COPIED_FROM']]],
    ['fnc main(): int { let int x = 10; val int y = x; set x <- y; return x; }',
     [['x',true],['y',false]], [['x','write'],['x','read'],['y','write'],['y','read'],['x','write'],['x','read']],
     [['y','x','COPIED_FROM'],['x','y','COPIED_FROM'],['return','x','COPIED_FROM']]],
    ['fnc main(): int { let int x = 10; set x <- x + 1; set x <- x + x; return x; }',
     [['x',true]], [['x','write'],['x','read'],['x','write'],['x','read'],['x','read'],['x','write'],['x','read']],
     [['x','x','DERIVED_FROM'],['x','x','DERIVED_FROM'],['return','x','COPIED_FROM']]]
  ];
  const key=n=>n==='return'?'main/0#return':'main/0#'+n+'@0';
  for(const [source,bindings,refs,flows] of fixtures){
    const before=compileAttoScalarV1(source);
    const rows=indexFactsV1(source,'src/mutable.atto').trim().split('\n').map(JSON.parse);
    assert.equal(rows[0].source_sha256,createHash('sha256').update(source).digest('hex'));
    const body=rows.filter(r=>r.fn==='main/0');
    assert.deepEqual(body.filter(r=>r.kind==='binding').map(r=>[r.id,r.name,r.mutable,r.role,r.param_index]),bindings.map(([n,m])=>[key(n),n,m,'local',null]));
    assert.deepEqual(body.filter(r=>r.kind==='ref').map(r=>[r.binding,r.access]),refs.map(([n,a])=>[key(n),a]));
    assert.deepEqual(body.filter(r=>r.kind==='flow').map(r=>[r.dst,r.src,r.rel]),flows.map(([d,s,r])=>[key(d),key(s),r]));
    assert.equal(compileAttoScalarV1(source),before);
    assert.deepEqual(indexFactsV1(source,'src/mutable.atto').trim().split('\n').map(JSON.parse),rows);
  }
});
test('mutable provenance fails closed for stale slots and unsupported expressions',async()=>{
  const {projectBody}=await import('../src/index-scalar-body-v1.mjs');
  const cap=slot=>({kind:'capture',slot});
  const lit={kind:'int',value:'1'};
  const local=(slot,init,body)=>({kind:'local',slot,init,body});
  const fn=body=>({name:'main',params:[],body});
  const metadata=new Map([[1,{name:'x',mutable:true}],[2,{name:'x',mutable:true,previousSlot:1}],[3,{name:'x',mutable:true,previousSlot:1}]]);
  const valid=local(1,lit,local(2,cap(1),cap(2)));
  assert.ok(projectBody(fn(valid),[],metadata));
  for(const body of [
    local(1,lit,local(2,cap(1),cap(1))),
    local(1,lit,local(2,cap(1),local(3,cap(2),cap(3)))),
    local(1,lit,local(2,cap(2),cap(2))),
    local(1,lit,local(2,{kind:'if'},cap(2))),
    local(1,lit,local(2,cap(1),local(1,lit,cap(1))))
  ])assert.equal(projectBody(fn(body),[],metadata),null);
  assert.equal(projectBody(fn(valid),[],new Map([[1,{name:'x',mutable:false}],[2,{name:'x',mutable:true,previousSlot:1}]])),null);
});

test('bounded mutable-local projector correspondence is mandatory',()=>{
  const path=fileURLToPath(new URL('./index-mutable-body-model.mjs',import.meta.url));
  const run=spawnSync(process.execPath,[path],{encoding:'utf8',timeout:60000});
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(JSON.parse(run.stdout),{worlds:4681,rows:95796,negative:54168});
});
