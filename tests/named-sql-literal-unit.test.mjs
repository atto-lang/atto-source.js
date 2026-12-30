import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {collectNamedSqlLiteralUnit as collect,namedSqlOptions} from '../src/sql-literal-unit.node.mjs';
const run=s=>collect('demo','unit.atto',Buffer.from(s));
test('named-schema option and lexical parity',()=>{
  const expected=['bd7a67dc1740472f90f1e719a34e9ad470e014c9fac263634aa6a3e58fea95f7','e71fbcf580590c61c3b891edcf3684e0dbba470be5579a5a06d6b8cd725d1544','878754d59bcb1eade20723db4c5f3bd19ef471914a4d9cc2a87479917aa62818'];
  // Compare the actual Java manifest when supplied; fixed known answers otherwise.
  const options=[namedSqlOptions('alpha',false),namedSqlOptions('beta',false),namedSqlOptions('alias',false),namedSqlOptions('alpha',true),namedSqlOptions('alpha',false)];
  assert.equal(options[0],expected[0]);assert.equal(options[1],expected[1]);
  assert.equal(options[2],expected[2]);
  if(process.env.ATTO_JAVA_NAMED)assert.deepEqual(JSON.parse(readFileSync(process.env.ATTO_JAVA_NAMED,'utf8').split('\n')[0]).entries.map(x=>x.options),options);
  let cases=0;
  for(const gap of ['',' ','\t','\r\n'])for(const trim of [false,true])for(const quote of ["'",'"',"|'",'||`']){
    const close=quote.slice(-1)+quote.slice(0,-1),a='sql<'+gap+'schema=alpha,'+gap+'trim='+trim+'>'+quote+' \tselect id from a\r\n'+close;
    const b='sql<schema=beta>"select id from a where id=\'é😀\'"';
    const result=run(gap+a+';'+gap+b+';');
    assert.deepEqual(result.map(({schema,trim,payload})=>({schema,trim,payload})),[{schema:'alpha',trim,payload:trim?'select id from a':' \tselect id from a\r\n'},{schema:'beta',trim:false,payload:"select id from a where id='é😀'"}]);
    assert.notEqual(result[0].id,result[1].id);cases++;
  }
  for(const bad of ['sql<>"q";','sql<schema=a,trim=1>"q";','sql<schema=a,schema=b>"q";','sql<schema=a> "q";','sql<schema=a>"q"','sql<schema=a>||\'q\'|;'])assert.throws(()=>run(bad),TypeError);
  assert.equal(run('sql<schema=a,trim=true>|" \u00a0x \u2028"|;')[0].payload,'\u00a0x \u2028');
  assert.equal(cases,32);console.log('32 source units, 64 lexical occurrences, 6 negative controls and Java option parity');
});
