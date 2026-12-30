// Source snapshot occurrence identity; caller supplies checked byte spans.
import {createHash} from 'node:crypto';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const pkgPattern=/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}(?![\s\S])/;
const pathPattern=/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*(?![\s\S])/;
export class CheckedSourceOccurrence {
  #bytes; #prefix;
  constructor(pkg,path,source) {
    if(typeof pkg!=='string' || !pkgPattern.test(pkg) || typeof path!=='string' || path.length>1024 || !pathPattern.test(path) || path.split('/').some(x=>x==='.' || x==='..') || !(source instanceof Uint8Array) || source.byteLength>16777216) throw new TypeError('source identity');
    this.#bytes=Buffer.from(source);
    new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(this.#bytes);
    this.#prefix='atto.checked-source-occurrence.v1\n'+pkg+'\n'+path+'\n'+hash(this.#bytes)+'\n';
  }
  snapshotIdentity() {
    return hash(Buffer.from('atto.checked-source-snapshot.v1\n'+this.#prefix,'ascii'));
  }
  identity(start,end) {
    const boundary=n=>n===this.#bytes.length || (this.#bytes[n]&0xc0)!==0x80;
    if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<0 || end<=start || end>this.#bytes.length || !boundary(start) || !boundary(end)) throw new TypeError('span');
    return hash(Buffer.from(this.#prefix+start+'\n'+end+'\n','ascii'));
  }
  census(literals) {
    if(!Array.isArray(literals) || literals.length>4096) throw new TypeError('census');
    const ordered=literals.map(x=>{
      if(!x || !Number.isSafeInteger(x.start) || !Number.isSafeInteger(x.end) || typeof x.payload!=='string')throw new TypeError('literal');
      return {start:x.start,end:x.end,payload:x.payload};
    }).sort((a,b)=>a.start-b.start);
    let previous=0;const result=[];
    for(const item of ordered) {
      if(item.start<previous)throw new TypeError('overlap');
      result.push({id:this.identity(item.start,item.end),payload:item.payload});previous=item.end;
    }
    return result;
  }
}
