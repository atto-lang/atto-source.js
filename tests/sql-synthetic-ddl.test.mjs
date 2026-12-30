import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {renderSyntheticSqlDdl as render} from '../src/sql-synthetic-ddl.node.mjs';
const col=(name,type,nullable=false,hasDefault=false)=>({name,type,nullable,hasDefault});
const table=(name,...columns)=>({name,columns});
test('synthetic schema DDL parity and fail-closed dialect limits',()=>{
  const schema=[table('z',col('id','INT')),table('a',col('id','INT'),col('name','TEXT',true),col('active','BOOL'),col('score','FLOAT',true))];
  const expected={sqlite:'CREATE TABLE "a" ("id" INTEGER NOT NULL, "name" TEXT, "active" BOOLEAN NOT NULL, "score" REAL);\nCREATE TABLE "z" ("id" INTEGER NOT NULL);\n',postgres:'CREATE TABLE "a" ("id" BIGINT NOT NULL, "name" TEXT, "active" BOOLEAN NOT NULL, "score" DOUBLE PRECISION);\nCREATE TABLE "z" ("id" BIGINT NOT NULL);\n'};
  for(const d of ['sqlite','postgres']) {
    assert.equal(render(schema,d),expected[d]);assert.equal(render(schema.toReversed(),d),expected[d]);
    if(process.env.ATTO_JAVA_DDL)assert.equal(render(schema,d),readFileSync(join(process.env.ATTO_JAVA_DDL,d.toUpperCase()+'.sql'),'utf8'));
  }
  for(const input of [[],[schema[0],schema[0]],[table('empty')],[table('a',col('id','INT',false,true))],[table('a'.repeat(64),col('id','INT'))],[table('a',col('id','INT'),col('id','TEXT'))],[table('a',col('id','constructor'))],[table('a',col('id','INT',0))],[table('a\n',col('id','INT'))],[table('select',col('id','INT'))]])assert.throws(()=>render(input,'postgres'),TypeError);
  assert.throws(()=>render([table('sqlite_hidden',col('id','INT'))],'sqlite'),TypeError);
  assert.throws(()=>render(schema,'mysql'),TypeError);
  let cases=0;
  for(const type of ['INT','TEXT','BOOL','FLOAT'])for(const nullable of [false,true])for(const d of ['sqlite','postgres']) {
    const a=render([table('a',col('id',type,nullable))],d);
    assert.equal(a.includes(' NOT NULL'),!nullable);cases++;
  }
  assert.equal(cases,16);console.log('2 Java DDL known answers, 16 type/nullability/dialect combinations, 12 rejection controls');
});
