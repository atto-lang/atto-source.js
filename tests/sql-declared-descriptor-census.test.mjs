import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {collectDeclaredSqlLiteralUnit as collect} from '../src/sql-literal-unit.node.mjs';
import {assembleDeclaredSqlCensus as assemble} from '../src/sql-declared-descriptor-census.node.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const frame=fields=>Buffer.from(fields.map(s=>Buffer.byteLength(s)+':'+s).join(''));
const prefix='define schema alpha as define table a as pub val int id; end end\ndefine schema beta as define table a as pub val String? id; end end\n';
const source=Buffer.from(prefix+'sql<schema=alpha>"select id from a";\nsql<schema=beta,trim=true>|" select id from a "|;');
const meta=(type,flag)=>frame(['atto.sql.checked-metadata.v1','SELECT id FROM a','0','0','1','id',type,flag]);
test('exact join of declared source and independent trusted descriptors',()=>{
  const lex=collect('demo','unit.atto',source),[a,b]=lex.literals;
  const da=[a.id,meta('INT','0')],db=[b.id,meta('TEXT','1')];
  const run=ds=>assemble('demo','unit.atto',source,ds);
  const good=run([da,db]);assert.deepEqual(good,run([db,da]));assert.equal(good.source,lex.source);
  for(const [id,provider,schema,options,payload,metadata] of good.entries){
    const l=lex.literals.find(x=>x.id===id);
    assert.equal(provider,hash('atto.sql.portable.v1'));assert.equal(schema,l.schemaFingerprint);assert.equal(options,l.options);assert.equal(payload.toString(),'select id from a');assert.deepEqual(metadata,id===a.id?da[1]:db[1]);
  }
  let cases=0;
  const pool=[da,db,[a.id,Buffer.from('bad')],['f'.repeat(64),db[1]],[b.id,'not bytes']];
  for(const x of pool)for(const y of pool){const valid=(x===da&&y===db)||(x===db&&y===da);if(valid)assert.deepEqual(run([x,y]),good);else assert.throws(()=>run([x,y]),TypeError);cases++;}
  for(const bad of [[],[da],[da,db,da],null])assert.throws(()=>run(bad),TypeError);
  assert.throws(()=>assemble('demo','other.atto',source,[da,db]),TypeError);
  assert.throws(()=>assemble('demo','unit.atto',Buffer.concat([source,Buffer.from(' ')]),[da,db]),TypeError);
  da[1].fill(0);assert.notDeepEqual(good.entries.find(x=>x[0]===a.id)[5],da[1]);
  assert.deepEqual(assemble('demo','unit.atto',Buffer.from(prefix),[]).entries,[]);
  console.log(cases+' descriptor sequences, order, stale source/path, ownership and empty controls');
});
