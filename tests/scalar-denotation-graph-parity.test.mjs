import test from 'node:test';
import assert from 'node:assert/strict';
import {compileToProgramIRV2,compileProgramV2} from '../src/program-v2.mjs';

// Independent graph walk. Missing and cyclic roots are distinct.
const names=['AliasA','AliasB','AliasC'];
const targets=[...names,'int','bool','Missing'];
function resolve(edges,root){
  const seen=new Set();
  while(names.includes(root)){
    if(seen.has(root))return 'cycle';
    seen.add(root);
    root=edges[names.indexOf(root)];
  }
  return root;
}
// Independent finite fixed-point model: propagate terminal types for at most N rounds.
function fixedPoint(edges){
  let state=edges.map(t=>names.includes(t)?null:t);
  for(let round=0;round<names.length;round++){
    state=state.map((value,i)=>value ?? state[names.indexOf(edges[i])]);
  }
  return state.map(t=>t ?? 'cycle');
}
const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
const main=(type,literal,body)=>`pub fnc main(): int { val ${type} item = ${literal}; ${body} }`;
const profiles=[
  ['int','42','return item;'],
  ['bool','true','if item then return 42; fi return 0;'],
  ['bool','false','if item then return 0; fi return 42;'],
];
const load=async esm=>import('data:text/javascript;charset=utf-8,'+encodeURIComponent(esm));

test('all three-node scalar graphs agree with independent whole-file admission oracle',async()=>{
  const controls=new Map(profiles.map(([type,literal,body])=>{
    const source=main(type,literal,body);
    return [type+':'+literal,{ir:compileToProgramIRV2(source),esm:compileProgramV2(source)}];
  }));
  let graphs=0,accepted=0,rejected=0,executions=0,mismatches=0;
  for(const a of targets)for(const b of targets)for(const c of targets){
    const edges=[a,b,c];
    const resolved=names.map(n=>resolve(edges,n));
    assert.deepEqual(fixedPoint(edges),resolved,'fixed-point and path oracles disagree');
    const decls=names.map((n,i)=>`denote type ${n} = ${edges[i]};`);
    graphs++;
    // All six declaration permutations, including invalid UNUSED aliases.
    for(const order of orders){
      const prefix=order.map(i=>decls[i]).join(' ')+' ';
      if(resolved.some(t=>t==='Missing'||t==='cycle')){
        const firstBad=order.map(i=>resolved[i]).find(t=>t==='Missing'||t==='cycle');
        assert.throws(()=>compileProgramV2(prefix+'pub fnc main(): int { return 42; }'),
          firstBad==='cycle'?/cyclic type denotation/:/unresolved denotation target/);
        rejected++;
        continue;
      }
      accepted++;
      for(let i=0;i<names.length;i++){
        for(const [type,literal,body] of profiles.filter(p=>p[0]===resolved[i])){
          const source=prefix+main(names[i],literal,body);
          const expected=controls.get(type+':'+literal);
          assert.deepEqual(compileToProgramIRV2(source),expected.ir,source);
          const esm=compileProgramV2(source);
          assert.equal(esm,expected.esm,source);
          assert.equal((await load(esm)).main(),42n,source);
          executions++;
        }
        const wrong=resolved[i]==='int'?'true':'42';
        assert.throws(()=>compileProgramV2(prefix+main(names[i],wrong,'return 42;')));
        mismatches++;
      }
    }
  }
  assert.equal(graphs,216);
  assert.equal(accepted,300);
  assert.equal(rejected,996);
  assert.equal(executions,1350);
  assert.equal(mismatches,900);
  console.log('DENOTE_GRAPH_PARITY graphs=%d accepted_orders=%d rejected_orders=%d guest_calls=%d initializer_rejects=%d',graphs,accepted,rejected,executions,mismatches);
});
