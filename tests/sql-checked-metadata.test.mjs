import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decodeSqlCheckedMetadata as decode} from '../src/sql-checked-metadata.mjs';
const item=(name,kind,nullable)=>({name,kind,nullable});
const fixtures=[
  {sql:'SELECT a.id AS aid, b.id AS bid FROM a LEFT JOIN b ON a.id = b.id',mutates:false,params:[],columns:[item('aid','INT',false),item('bid','INT',true)]},
  {sql:'UPDATE a SET v = ? WHERE id = ?',mutates:true,params:[item('value','TEXT',true),item('id','INT',false)],columns:[]},
  {sql:'SELECT id FROM a WHERE id = ? OR id = ?',mutates:false,params:[item('x','INT',false),item('x','INT',false)],columns:[item('id','INT',false)]},
  {sql:"SELECT v FROM a WHERE v = 'é😀'",mutates:false,params:[],columns:[item('v','TEXT',true)]},
];
function encode({sql,mutates,params,columns}) {
  const fields=['atto.sql.checked-metadata.v1',sql,String(+mutates)];
  for(const list of [params,columns]) {
    fields.push(String(list.length));for(const {name,kind,nullable} of list)fields.push(name,kind,String(+nullable));
  }
  return Buffer.concat(fields.map(s=>{const b=Buffer.from(s);return Buffer.concat([Buffer.from(b.length+':'),b]);}));
}
test('typed SQL descriptor parity and full prefix rejection',()=>{
  const encoded=fixtures.map(encode);let cuts=0;
  if(process.env.ATTO_JAVA_DESCRIPTORS) assert.deepEqual(readFileSync(process.env.ATTO_JAVA_DESCRIPTORS,'ascii').trim().split('\n').map(x=>Buffer.from(x,'hex')),encoded);
  for(let i=0;i<encoded.length;i++) {
    assert.deepEqual(decode(encoded[i]),fixtures[i]);
    for(let j=0;j<encoded[i].length;j++){assert.throws(()=>decode(encoded[i].subarray(0,j)),TypeError);cuts++;}
  }
  const data=encoded[0],str=data.toString('utf8');
  const bad=[Buffer.concat([Buffer.from('0'),data]),Buffer.concat([data,Buffer.from('0:')]),Buffer.from(str.replace('3:INT','3:XYZ')),Buffer.from(str.replace('1:0','1:2')),Buffer.from(str.replace('3:aid','3:a\0d')),Buffer.from('9999999:'),Buffer.alloc(1048577),Buffer.from(str.replace(/^([0-9]+):/,'$1\n:')),Buffer.from(str.replace('1:0','2:0\n'))];
  const high=Buffer.from(data);high[0]|=128;bad.push(high);
  const invalid=Buffer.from(data);invalid[invalid.indexOf(Buffer.from('aid'))]=255;bad.push(invalid);
  for(const b of bad)assert.throws(()=>decode(b),TypeError);
  assert.equal(cuts,441);
  assert.deepEqual(decode(encode({...fixtures[3],sql:'\ufeff'+fixtures[3].sql})),{...fixtures[3],sql:'\ufeff'+fixtures[3].sql});
  console.log(`${cuts} truncations, ${bad.length} malformed controls, BOM preservation, 4 fixtures`);
});
