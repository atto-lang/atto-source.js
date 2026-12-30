import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectDeclaredSqlLiteralUnit as collect} from '../src/sql-literal-unit.node.mjs';
const run=s=>collect('demo','unit.atto',Buffer.from(s));
const decl=(name,kind)=>'define schema '+name+' as define table a as pub val '+kind+' id; end end\n';
const literal=name=>'sql<schema='+name+'>"select id from a";\n';
const ints='0cfc6fd329570b1cf44fe61b0dd79787391ac563039f74cd78f0cbe2ae540f5c';
const texts='10884fd4071d101472ad6f6a73c090aa5d811aad4a257815cb7fa359914937a7';
test('bind each occurrence to its selected logical schema',()=>{
  const declarations=[decl('alpha','int'),decl('beta','String?'),decl('alias','int')];
  const queries=literal('alpha')+literal('beta')+literal('alias');
  for(const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]){
    const result=run(order.map(i=>declarations[i]).join('')+queries);
    assert.deepEqual(result.literals.map(x=>x.schemaFingerprint),[ints,texts,ints]);
    assert.notEqual(result.literals[0].options,result.literals[2].options);
    assert.equal(new Set(result.literals.map(x=>x.id)).size,3);
  }
  const base=declarations.join('')+queries;
  const original=run(base),changed=run(base.replace('pub val int id;','pub val String? id;'));
  assert.deepEqual(changed.literals.map(x=>x.schemaFingerprint),[texts,texts,ints]);
  assert.notEqual(changed.source,original.source);
  assert.ok(changed.literals.every((x,i)=>x.id!==original.literals[i].id));
  assert.deepEqual(run(declarations.join('')).literals,[]);
  assert.throws(()=>run(base+literal('missing')),TypeError);
  console.log('six declaration permutations, 18 schema bindings, schema drift, empty and unknown-schema controls');
});
