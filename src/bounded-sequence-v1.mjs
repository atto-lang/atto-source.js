// Explicit trusted-host bounded scalar profile. Emit ESM, never eval source.
// No general collections, identity, aliasing, or tenant isolation claim.
const BAD=()=>Object.assign(new Error('unsupported bounded scalar sequence source'),{code:'E_SEQUENCE_PROFILE'});
function parse(source){
 if(typeof source!=='string'||source.length>65536||/[^\x09\x0a\x0d\x20-\x7e]/.test(source))throw BAD();
 const t=[];let off=0;
 while(off<source.length){
  const s=source.slice(off);
  const skip=/^(?:[ \t\r\n]+|\/\/[^\r\n]*)/.exec(s);
  if(skip){off+=skip[0].length;continue;}
  const m=/^(?:[A-Za-z_][A-Za-z_0-9]*|[0-9]+|[(){}\[\]:;,.=<>-])/.exec(s);
  if(!m||t.length===1024)throw BAD();t.push(m[0]);off+=m[0].length;
 }
 let at=0;
 const eat=x=>{if(t[at]!==x)return false;at++;return true;};
 const need=x=>{if(!eat(x))throw BAD();};
 const name=()=>{const n=t[at++];if(!['selector','slots','pair','index'].includes(n))throw BAD();return n;};
 const num=()=>{const neg=eat('-'),n=t[at++];if(!/^[0-9]{1,19}$/.test(n??''))throw BAD();const v=BigInt((neg?'-':'')+n);if(v<-(1n<<63n)||v>(1n<<63n)-1n)throw BAD();return v;};
 need('fnc');const selector=name();need('(');need(')');need(':');need('int');need('{');need('return');const selected=num();need(';');need('}');
 need('pub');need('fnc');need('main');need('(');need(')');need(':');need('void');need('{');
 const array=eat('val');let kind='int';if(array){need('Array');need('<');if(eat('bool'))kind='bool';else need('int');need('>');}else need('const');
 const cell=()=>kind==='int'?num():eat('false')?false:eat('true')?true:(()=>{throw BAD();})();
 const root=name();if(root===selector)throw BAD();need('=');
 if(array)need('[');else{need('tuple');need('(');}
 const cells=[];for(;;){if(cells.length===16)throw BAD();cells.push(cell());if(eat(array?']':')'))break;need(',');}
 need(';');need('val');need('int');const binding=name();if(binding===root||binding===selector)throw BAD();
 need('=');need(selector);need('(');need(')');need(';');
 const index=()=>{need('[');const value=eat(binding)?null:num();need(']');return value;};
 const ops=[];while(!eat('return')){
  if(ops.length===32)throw BAD();
  if(eat('stdio')){need('.');need('println');need('(');need(root);const i=index();need(')');need(';');ops.push({i});}
  else if(array&&eat(kind==='bool'?'Boolean':'Integer')){need('.');need('sort');need('(');need(root);need(')');need(';');ops.push({sort:'asc'});}
  else if(array&&eat(root)){
   if(eat('.')){const sort=eat('sort')?'asc':eat('sort_desc')?'desc':null;if(!sort)throw BAD();need('(');need(')');need(';');ops.push({sort});}
   else {const i=index();need('=');const value=cell();need(';');ops.push({i,value});}
  }
  else throw BAD();
 }
 need(';');need('}');if(at!==t.length||!ops.length)throw BAD();
 return {selected,cells,ops,kind};
}
const literal=v=>v.toString()+'n';
// All generated identifiers and punctuation are compiler-owned. Only checked
// signed decimal constants flow into code. No guest text is interpolated.
export function compileBoundedSequenceV1(source,{allowStdio=false,storage='scalar'}={}){
 if(allowStdio!==true)throw Object.assign(new Error('explicit stdout grant required'),{code:'E_PERMISSION'});
 if(storage!=='scalar'&&storage!=='heap32')throw BAD();
 const {selected,cells,ops,kind}=parse(source);
 // The existing trusted Heap32 ABI stores signed i64 only; do not silently coerce Boolean values.
 if(storage==='heap32'){if(kind!=='int')throw BAD();return emitHeap32(selected,cells,ops);}
 const cellLiteral=v=>kind==='bool'?(v?'true':'false'):literal(v);
 const lines=['export function sequence_run(index,print) {',
 'if(typeof index!=="bigint" || index < -9223372036854775808n || index > 9223372036854775807n || typeof print!=="function") throw new TypeError("host ABI");'];
 cells.forEach((v,i)=>lines.push('let c'+i+'='+cellLiteral(v)+';'));
 ops.forEach(({i,value,sort},k)=>{
  if(sort!==undefined){
   const cmp=sort==='asc'?'>':'<';
   for(let pass=1;pass<cells.length;pass++)for(let j=0;j<cells.length-pass;j++)
    {
     const a='c'+j,b='c'+(j+1);
     const condition=kind==='bool'?(sort==='asc'?a+'&&!'+b:'!'+a+'&&'+b):a+cmp+b;
     lines.push('if('+condition+'){const tmp='+a+';'+a+'='+b+';'+b+'=tmp;}');
    }
   return;
  }
  lines.push('const i'+k+'='+(i===null?'index':literal(i))+';');
  lines.push('if(i'+k+'<0n || i'+k+'>='+cells.length+'n)return 10;');
  lines.push('switch(i'+k+'){');
  cells.forEach((_,j)=>lines.push('case '+j+'n:'+(value===undefined?'print(c'+j+');':'c'+j+'='+cellLiteral(value)+';')+'break;'));
  lines.push('default:return 10;}');
 });
 lines.push('return 0;}','export function main(print){return sequence_run('+literal(selected)+',print);}');
 return lines.join('\n')+'\n';
}

/** Trusted synchronous storage adapter ABI. No guest reference escapes. */
function emitHeap32(selected,cells,ops){
 const lines=['export function sequence_run(index,print,storage) {',
 'if(typeof index!=="bigint" || index < -9223372036854775808n || index > 9223372036854775807n || typeof print!=="function") throw new TypeError("host ABI");',
 'if(!storage || typeof storage.acquire!=="function" || typeof storage.read!=="function" || typeof storage.write!=="function" || typeof storage.release!=="function")throw new TypeError("storage ABI");',
 'if(!storage.acquire('+cells.length+'))return 12;',
 'try {'];
 cells.forEach((v,i)=>lines.push('storage.write('+i+','+literal(v)+');'));
 ops.forEach(({i,value,sort},k)=>{
  if(sort!==undefined){
   const cmp=sort==='asc'?'>':'<';
   // Trusted synchronous adapter; read each slot once and release even on failure.
   for(let pass=1;pass<cells.length;pass++)for(let j=0;j<cells.length-pass;j++)
    lines.push('{const a=storage.read('+j+'),b=storage.read('+(j+1)+');if(a'+cmp+'b){storage.write('+j+',b);storage.write('+(j+1)+',a);}}');
   return;
  }
  lines.push('const i'+k+'='+(i===null?'index':literal(i))+';');
  lines.push('if(i'+k+'<0n || i'+k+'>='+cells.length+'n)return 10;');
  lines.push('switch(i'+k+'){');
  cells.forEach((_,j)=>lines.push('case '+j+'n:'+(value===undefined?'print(storage.read('+j+'));':'storage.write('+j+','+literal(value)+');')+'break;'));
  lines.push('default:return 10;}');
 });
 lines.push('return 0;}finally{storage.release();}}','export function main(print,storage){return sequence_run('+literal(selected)+',print,storage);}');
 return lines.join('\n')+'\n';
}
