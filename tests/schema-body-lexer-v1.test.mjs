import {test} from "node:test";
import assert from "node:assert/strict";
import {inspectSchemaBody,compile} from "../src/compiler.mjs";
const identity={object_id:"u",object_name:"user",fields:[{id:"b",name:"name"},{id:"a",name:"age"}]};
const source="define schema user as optional nullable string name; i64 age; end";
const expected='{"objects":[{"fields":[{"id":"a","name":"age","nullable":false,"required":true,"type":"i64"},{"id":"b","name":"name","nullable":true,"required":false,"type":"string"}],"id":"u","kind":"record","name":"user"}],"profile":"data","schema":"atto.schema-ir.scalar.v1"}';
test("actual compiler lexer and scalar IR export preview",()=>{
  assert.equal(inspectSchemaBody(source,identity).canonical,expected);
  assert.equal(inspectSchemaBody("define schema user as i64 age; optional nullable string name; end",identity).canonical,expected);
  assert.throws(()=>inspectSchemaBody(source.replace(" as "," conforms c as "),identity));
  assert.throws(()=>inspectSchemaBody(source+" end",identity));
  assert.throws(()=>inspectSchemaBody(source.replace("i64 age","i64 age = 1"),identity));
  assert.throws(()=>inspectSchemaBody(source.replace("i64 age","i64 age; i64 age"),identity));
  assert.throws(()=>inspectSchemaBody("define schema user as i64 susp; end",{object_id:"u",object_name:"user",fields:[{id:"a",name:"suspends"}]}));
  assert.throws(()=>compile(source));
});
