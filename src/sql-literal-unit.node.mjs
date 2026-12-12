// Restricted sql<> unit decoder; no SQL checking or general AttoLang parsing.
import {CheckedSourceOccurrence} from './checked-source-occurrence.node.mjs';
const space=c=>c===' '||c==='\t'||c==='\r'||c==='\n';
export function collectSqlLiteralUnit(pkg,path,source) {
  if(!(source instanceof Uint8Array)||source.byteLength>65536)throw new TypeError('source budget');
  const bytes=Buffer.from(source), text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const snapshot=new CheckedSourceOccurrence(pkg,path,bytes), literals=[];
  let cursor=0,offset=0;
  while(cursor<text.length) {
    let start=cursor;while(start<text.length&&space(text[start]))start++;
    offset+=start-cursor;
    if(start===text.length)break;
    if(literals.length>=4096||!text.startsWith('sql<>',start))throw new TypeError('expected sql<> literal');
    let at=start+5,pipes=0;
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
    literals.push({start:offset,end:endByte,payload});cursor=end;offset=endByte;
    while(cursor<text.length&&space(text[cursor])){cursor++;offset++;}
    if(text[cursor]!==';')throw new TypeError('semicolon');cursor++;offset++;
  }
  return snapshot.census(literals);
}
