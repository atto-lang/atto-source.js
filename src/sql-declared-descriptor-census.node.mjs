// Join a restricted lexical census with descriptors from a trusted SQL checker.
// This is not a SQL semantic checker. Never take the expected descriptors from
// the bundle being validated or from an untrusted receipt producer.
import {createHash} from 'node:crypto';
import {collectDeclaredSqlLiteralUnit} from './sql-literal-unit.node.mjs';
import {decodeSqlCheckedMetadata} from './sql-checked-metadata.mjs';
const provider=createHash('sha256').update('atto.sql.portable.v1','ascii').digest('hex');
export function assembleDeclaredSqlCensus(pkg,path,source,descriptors){
  const collected=collectDeclaredSqlLiteralUnit(pkg,path,source);
  if(!Array.isArray(descriptors)||descriptors.length!==collected.literals.length)throw new TypeError('descriptor inventory');
  const remaining=new Map(collected.literals.map(l=>[l.id,l]));
  const entries=[];let total=0;
  for(const descriptor of descriptors){
    if(!Array.isArray(descriptor)||descriptor.length!==2)throw new TypeError('descriptor entry');
    const [id,metadata]=descriptor;
    const literal=remaining.get(id);
    if(!literal||!Buffer.isBuffer(metadata)||metadata.length>1048576)throw new TypeError('descriptor identity or bytes');
    const payload=Buffer.from(literal.payload,'utf8');
    if((total+=metadata.length+payload.length)>16777216)throw new TypeError('descriptor aggregate budget');
    const copy=Buffer.from(metadata);decodeSqlCheckedMetadata(copy);
    entries.push([id,provider,literal.schemaFingerprint,literal.options,payload,copy]);
    remaining.delete(id);
  }
  if(remaining.size)throw new TypeError('missing descriptor');
  entries.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return {source:collected.source,entries};
}
