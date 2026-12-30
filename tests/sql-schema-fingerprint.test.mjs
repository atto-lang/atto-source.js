import {test} from 'node:test';
import assert from 'node:assert/strict';
import {logicalSqlSchemaFingerprint as fp} from '../src/sql-schema-fingerprint.node.mjs';
import {parseSqlSchemaDeclarations as parse} from '../src/sql-schema-declarations.node.mjs';
const col=(name,type,nullable=false,hasDefault=false)=>({name,type,nullable,hasDefault});
const table=(name,...columns)=>({name,columns});
test('logical schema known answers and field separation',()=>{
  const a=table('a',col('id','INT')),b=table('a',col('id','TEXT',true));
  assert.equal(fp([a]),'0cfc6fd329570b1cf44fe61b0dd79787391ac563039f74cd78f0cbe2ae540f5c');
  assert.equal(fp([b]),'10884fd4071d101472ad6f6a73c090aa5d811aad4a257815cb7fa359914937a7');
  const hashes=new Set();let cases=0;
  for(const type of ['INT','TEXT','BOOL','FLOAT'])for(const nullable of [false,true])for(const hasDefault of [false,true]){
    const x=table('a',col('id',type,nullable,hasDefault),col('label','TEXT',true)),y=table('b',col('id','INT'));
    const h=fp([x,y]);assert.equal(h,fp([y,x]));assert.equal(hashes.has(h),false);hashes.add(h);
    const reversed=fp([{...x,columns:x.columns.toReversed()},y]);assert.equal(hashes.has(reversed),false);hashes.add(reversed);cases++;
  }
  for(const bad of [[],[a,a],[table('a')],[table('a',col('id','INT'),col('id','TEXT'))],[table('a',col('id','UNKNOWN'))],[table('a\n',col('id','INT'))],[table('select',col('id','INT'))],[table('a',col('id','INT',0))],[table('a',col('id','INT',false,1))]])assert.throws(()=>fp(bad),TypeError);
  const schemas=parse('define schema alpha as define table a as pub val int id; end end define schema beta as define table a as pub val String? id; end end').schemas;
  assert.equal(fp(schemas.get('alpha')),fp([a]));assert.equal(fp(schemas.get('beta')),fp([b]));
  assert.equal(cases,16);assert.equal(hashes.size,32);console.log('two shared known answers, 16 schema combinations, 32 digests, nine negatives and two declared schema controls');
});
