import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {collectDeclaredSqlLiteralUnit as collect,collectNamedSqlLiteralUnit,collectSqlLiteralUnit} from '../src/sql-literal-unit.node.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const run=s=>collect('demo','unit.atto',Buffer.from(s));
const prefix='define schema alpha as define table a as pub val int id; end end\r\ndefine schema beta as define table a as pub val String? id; end end\n';
test('declared source collection binds full-file spans and selected schemas',()=>{
  let count=0;
  for(const gap of ['',' ','\t','\r\n'])for(const trim of [false,true])for(const quote of ["'",'"',"|'",'||'+String.fromCharCode(96)]){
    const close=quote.slice(-1)+quote.slice(0,-1),a='sql<schema=alpha,trim='+trim+'>'+quote+' \tselect id from a\r\n'+close;
    const b='sql<schema=beta>|"select id from a where id=\'é😀\'"|';
    const source=prefix+gap+a+';'+gap+b+';';
    const out=run(source),frame='atto.checked-source-occurrence.v1\ndemo\nunit.atto\n'+hash(Buffer.from(source))+'\n';
    const start=Buffer.byteLength(prefix+gap),end=start+Buffer.byteLength(a),next=end+1+gap.length;
    assert.equal(out.source,hash('atto.checked-source-snapshot.v1\n'+frame));
    assert.deepEqual(out.literals.map(x=>x.id),[hash(frame+start+'\n'+end+'\n'),hash(frame+next+'\n'+(next+Buffer.byteLength(b))+'\n')]);
    assert.deepEqual(out.literals.map(x=>x.payload),[trim?'select id from a':' \tselect id from a\r\n',"select id from a where id='é😀'"]);
    assert.equal(out.schemas.get('alpha')[0].columns[0].type,'INT');assert.equal(out.schemas.get('beta')[0].columns[0].nullable,true);count++;
  }
  assert.deepEqual(run(prefix).literals,[]);
  for(const bad of [prefix+'sql<schema=missing>"q";',prefix+'sql<>"q";',prefix+'sql<schema=alpha>"q"',prefix+'sql<schema=alpha>"q"; broken',prefix.replace('String?','bytes'),prefix.replace('schema beta','schema alpha'),prefix+'define schema later as end'])assert.throws(()=>run(bad),TypeError);
  assert.throws(()=>collect('demo','unit.atto',Buffer.from([255])),TypeError);
  assert.equal(collectNamedSqlLiteralUnit('demo','unit.atto',Buffer.from('sql<schema=alpha>"q";'))[0].payload,'q');
  assert.equal(collectSqlLiteralUnit('demo','unit.atto',Buffer.from('sql<>"q";'))[0].payload,'q');
  assert.equal(count,32);console.log('32 complete source units, 64 independently computed identities, eight negatives and legacy controls');
});
