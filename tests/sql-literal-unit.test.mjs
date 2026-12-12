import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {collectSqlLiteralUnit as collect} from '../src/sql-literal-unit.node.mjs';
const run=s=>collect('demo','src/unit.atto',Buffer.from(s));
test('restricted source unit, exact Java occurrence IDs and payloads',()=>{
  const first="sql<>||\"select v from a where v='é😀'\"||",second="sql<>|'select id from a'|";
  const source=' \r\n'+first+';\t'+second+';\n'+second+';';
  const result=run(source);
  assert.equal(result.length,3);assert.notEqual(result[1].id,result[2].id);
  assert.deepEqual(result.map(x=>x.payload),["select v from a where v='é😀'",'select id from a','select id from a']);
  if(process.env.ATTO_JAVA_UNIT){
    const root=process.env.ATTO_JAVA_UNIT;
    const manifest=JSON.parse(readFileSync(join(root,'manifest.json'),'utf8'));
    assert.deepEqual(manifest.entries.map(x=>x.literal).sort(),result.map(x=>x.id).sort());
    for(const item of result)assert.equal(readFileSync(join(root,item.id+'.payload'),'utf8'),item.payload);
  }
  assert.deepEqual(run(' \t\r\n'),[]);
  let fences=0;
  for(const quote of ["'",'"','\x60'])for(let n=1;n<=32;n++) {
    const p='|'.repeat(n),payload='é😀\r\n'+quote+'|'.repeat(n-1)+'x';
    assert.equal(run('sql<>'+p+quote+payload+quote+p+';')[0].payload,payload);fences++;
  }
  for(const bad of [second,second+'; extra',second+'; // comment','"'+second+'";',"sql<Postgres>\"select id from a\";","sql<trim=true>\"select id from a\";","sql<> \"select id from a\";","sql<>||'select id from a'|;",'x'.repeat(65537),"sql<>\"select id from a\";;","sql<>\"a\\b\";","sql<>"+'|'.repeat(33)+"'a'"+'|'.repeat(33)+';'])assert.throws(()=>run(bad),TypeError);
  assert.throws(()=>collect('demo','src/unit.atto',Buffer.from([255])),TypeError);
  console.log(`${fences} raw fence cases, 13 negative source controls, Java artifact comparison when supplied`);
});
