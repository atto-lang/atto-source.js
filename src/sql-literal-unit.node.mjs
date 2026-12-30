// Restricted sql<> unit decoder; no SQL checking or general AttoLang parsing.
import {createHash} from 'node:crypto';
import {logicalSqlSchemaFingerprint} from './sql-schema-fingerprint.node.mjs';
import {parseSqlSchemaDeclarations} from './sql-schema-declarations.node.mjs';
import {CheckedSourceOccurrence} from './checked-source-occurrence.node.mjs';
const space=c=>c===' '||c==='\t'||c==='\r'||c==='\n';
export function collectSqlLiteralUnit(pkg,path,source) {
  return collect(pkg,path,source,false);
}
export function collectNamedSqlLiteralUnit(pkg,path,source) {
  return collect(pkg,path,source,true);
}
export function namedSqlOptions(schema,trim) {
  if(typeof schema!=='string'||!(/^[a-z_][a-z0-9_]{0,127}(?![\s\S])/.test(schema))||typeof trim!=='boolean')throw new TypeError('options');
  return createHash('sha256').update('atto.sql.named-schema-options.v1\n'+schema+'\n'+Number(trim)+'\n','ascii').digest('hex');
}
export function collectDeclaredSqlLiteralUnit(pkg,path,source) {
  return collect(pkg,path,source,true,true);
}
function collect(pkg,path,source,named,declared=false) {
  if(!(source instanceof Uint8Array)||source.byteLength>65536)throw new TypeError('source budget');
  const bytes=Buffer.from(source), text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const snapshot=new CheckedSourceOccurrence(pkg,path,bytes), literals=[];
  const header=/sql<[ \t\r\n]*schema[ \t\r\n]*=[ \t\r\n]*([a-z_][a-z0-9_]{0,127})[ \t\r\n]*(?:,[ \t\r\n]*trim[ \t\r\n]*=[ \t\r\n]*(true|false)[ \t\r\n]*)?>/y;
  const prefix=declared?parseSqlSchemaDeclarations(text):null;
  let cursor=prefix?.next??0,offset=Buffer.byteLength(text.slice(0,cursor));
  while(cursor<text.length) {
    let start=cursor;while(start<text.length&&space(text[start]))start++;
    offset+=start-cursor;
    if(start===text.length)break;
    if(literals.length>=4096)throw new TypeError('census');
    let at=start+5,pipes=0,schema,trim;
    if(named){header.lastIndex=start;const match=header.exec(text);if(!match)throw new TypeError('schema header');schema=match[1];if(prefix&&!prefix.schemas.has(schema))throw new TypeError('unknown schema');trim=match[2]==='true';at=header.lastIndex;}
    else if(!text.startsWith('sql<>',start))throw new TypeError('expected sql<> literal');
    while(text[at]==='|'){at++;pipes++;}
    if(pipes>32)throw new TypeError('fence limit');
    const quote=text[at++];
    if(quote!=="'"&&quote!=='"'&&!(pipes&&quote==='`'))throw new TypeError('quote');
    const body=at;let end=-1,payload;
    while(at<text.length) {
      const c=text[at++];
      if(!pipes&&c==='\\')throw new TypeError('escape');
      if(c!==quote)continue;
      const close=at-1;
      if(pipes){while(text[at]==='|')at++;if(at-close-1!==pipes)continue;}
      end=at;payload=text.slice(body,close);break;
    }
    if(end<0)throw new TypeError('unterminated literal');
    const endByte=offset+Buffer.byteLength(text.slice(start,end));
    literals.push({start:offset,end:endByte,payload,schema,trim});cursor=end;offset=endByte;
    while(cursor<text.length&&space(text[cursor])){cursor++;offset++;}
    if(text[cursor]!==';')throw new TypeError('semicolon');cursor++;offset++;
  }
  const result=snapshot.census(literals);
  if(!named)return result;
  const resolved=result.map((item,i)=>{const {schema,trim}=literals[i];return {...item,schema,trim,options:namedSqlOptions(schema,trim),payload:trim?item.payload.replace(/^[ \t\r\n]+|[ \t\r\n]+(?![\s\S])/g,''):item.payload};});
  if(!declared)return resolved;
  const fingerprints=new Map([...prefix.schemas].map(([name,tables])=>[name,logicalSqlSchemaFingerprint(tables)]));
  return {schemas:prefix.schemas,literals:resolved.map(item=>({...item,schemaFingerprint:fingerprints.get(item.schema)})),source:snapshot.snapshotIdentity()};
}
