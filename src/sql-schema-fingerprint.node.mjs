// Canonical logical-schema encoding; does not certify database compatibility.
import {createHash} from 'node:crypto';
const reserved=new Set('select from where and or not is null like in order by asc desc limit insert into values update set delete join inner on as true false left right full outer cross natural using'.split(' '));
const kinds=new Set(['INT','TEXT','BOOL','FLOAT']);
const ident=s=>typeof s==='string'&&s.length<=128&&/^[a-z_][a-z0-9_]*$(?![\s\S])/.test(s)&&!reserved.has(s);
export function logicalSqlSchemaFingerprint(tables){
  if(!Array.isArray(tables)||!tables.length||tables.length>128)throw new TypeError('schema budget');
  const fields=['atto.sql.logical-schema.v1',String(tables.length)],names=new Set();
  for(const table of tables){
    if(!table||!ident(table.name)||names.has(table.name)||!Array.isArray(table.columns)||!table.columns.length||table.columns.length>256)throw new TypeError('table');
    names.add(table.name);
  }
  for(const table of tables.slice().sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
    fields.push(table.name,String(table.columns.length));const cols=new Set();
    for(const c of table.columns){
      if(!c||!ident(c.name)||cols.has(c.name)||!kinds.has(c.type)||typeof c.nullable!=='boolean'||typeof c.hasDefault!=='boolean')throw new TypeError('column');
      cols.add(c.name);fields.push(c.name,c.type,c.nullable?'1':'0',c.hasDefault?'1':'0');
    }
  }
  const hash=createHash('sha256');for(const s of fields){hash.update(String(Buffer.byteLength(s))+':','ascii');hash.update(s,'utf8');}return hash.digest('hex');
}
