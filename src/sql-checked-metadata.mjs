// Portable checked SQL descriptor decoder; metadata is not execution evidence.
const utf8 = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const kinds = new Set(['INT','TEXT','BOOL','FLOAT']);
export function decodeSqlCheckedMetadata(data) {
  if (!(data instanceof Uint8Array) || data.byteLength>1048576) throw new TypeError('descriptor budget');
  const bytes=Buffer.from(data); let pos=0;
  function field() {
    let end=pos;
    while(end<bytes.length && end-pos<7 && bytes[end]!==58) end++;
    if(end===bytes.length || bytes[end]!==58 || end-pos>6) throw new TypeError('length');
    const length=bytes.subarray(pos,end).toString('latin1');
    if(!/^(0|[1-9][0-9]{0,5})(?![\s\S])/.test(length)) throw new TypeError('length');
    const size=Number(length); pos=end+1;
    if(size>262144 || size>bytes.length-pos) throw new TypeError('field budget');
    const value=utf8.decode(bytes.subarray(pos,pos+size));pos+=size;
    if(value.includes('\0')) throw new TypeError('NUL');
    return value;
  }
  function flag() {
    const value=field();if(value!=='0' && value!=='1') throw new TypeError('flag');return value==='1';
  }
  function items() {
    const count=field();
    if(!/^(0|[1-9][0-9]{0,5})(?![\s\S])/.test(count) || Number(count)>Math.floor((bytes.length-pos)/8)) throw new TypeError('count');
    const result=[];
    for(let i=0;i<Number(count);i++) {
      const name=field(),kind=field(),nullable=flag();
      if(!name || !kinds.has(kind)) throw new TypeError('typed field');
      result.push({name,kind,nullable});
    }
    return result;
  }
  if(field()!=='atto.sql.checked-metadata.v1') throw new TypeError('domain');
  const sql=field(),mutates=flag(),params=items(),columns=items();
  if(!sql || pos!==bytes.length) throw new TypeError('empty SQL or trailing bytes');
  return {sql,mutates,params,columns};
}
