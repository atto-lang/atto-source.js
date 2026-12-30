import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseSqlSchemaDeclarations as parse} from '../src/sql-schema-declarations.node.mjs';
const schema=(name,columns)=>'define schema '+name+' as define table a as '+columns+' end end';
test('restricted schema prefix type, nullability, offsets and admission',()=>{
  let cases=0;
  for(const [kind,type] of [['int','INT'],['String','TEXT'],['bool','BOOL'],['float','FLOAT']])for(const nullable of [false,true])for(const gap of [' ','\t','\r\n']){
    const prefix=schema('alpha','pub val '+kind+(nullable?'?':'')+' id;').replaceAll(' ',gap)+gap;
    const result=parse(prefix+'sql<schema=alpha>"select id from a";');
    assert.equal(result.next,prefix.length);
    assert.deepEqual(result.schemas.get('alpha'),[{name:'a',columns:[{name:'id',type,nullable,hasDefault:false}]}]);cases++;
  }
  const good=schema('alpha','pub val int id;');
  for(const bad of ['', 'define schema alpha as end',schema('alpha',''),schema('alpha','pub val int id; pub val int id;'),schema('alpha','pub val bytes id;'),schema('alpha','pub val int id'),good+' '+good,'define schema alpha as define table a as pub val int id; end define table a as pub val int id; end end',schema('ALPHA','pub val int id;'),schema('alpha','pub val int select;'),'defineschema alpha as end',good.slice(0,-3),schema('alpha','pub val int '+ 'a'.repeat(129)+';'),schema('alpha',Array.from({length:257},(_,i)=>'pub val int c'+i+';').join(' '))])assert.throws(()=>parse(bad),TypeError);
  assert.equal(parse(good+' '+schema('beta','pub val String? id;')).schemas.size,2);
  assert.equal(parse(schema('select','pub val int id;')).schemas.size,1);
  assert.equal(cases,24);console.log('24 declaration profiles, 14 negatives and two schema controls');
});
