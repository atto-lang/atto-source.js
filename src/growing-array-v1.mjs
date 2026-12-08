// Opt-in closed scalar profile, not general collection lowering.
// Fixed per-invocation typed backing; no guest identifiers in emitted ESM.
const BAD=()=>Object.assign(new Error('unsupported bounded growable Array source'),{code:'E_SEQUENCE_PROFILE'});
function parse(source){
 if(typeof source!=='string'||source.length>65536||/[^\x09\x0a\x0d\x20-\x7e]/.test(source))throw BAD();
 const t=[];let off=0;
 while(off<source.length){
  const s=source.slice(off),skip=/^(?:[ \t\r\n]+|\/\/[^\r\n]*)/.exec(s);
  if(skip){off+=skip[0].length;continue;}
  const m=/^(?:[A-Za-z_][A-Za-z_0-9]*|[0-9]+|[(){}:;,.=<>-])/.exec(s);
  if(!m||t.length===1024)throw BAD();t.push(m[0]);off+=m[0].length;
 }
 let at=0;const eat=x=>{if(t[at]!==x)return false;at++;return true;};
 const need=x=>{if(!eat(x))throw BAD();};
 const name=()=>{const n=t[at++];if(!['selector','slots','index','v','chosen','pair'].includes(n))throw BAD();return n;};
 const num=()=>{const neg=eat('-'),n=t[at++];if(!/^[0-9]{1,19}$/.test(n??''))throw BAD();const v=BigInt((neg?'-':'')+n);if(v<-(1n<<63n)||v>(1n<<63n)-1n)throw BAD();return v;};
 need('fnc');const selector=name();need('(');need(')');need(':');need('int');need('{');need('return');const selected=num();need(';');need('}');
 need('pub');need('fnc');need('main');need('(');need(')');need(':');need('void');need('{');
 need('let');need('mut');need('Array');need('<');need('int');need('>');const root=name();if(root===selector)throw BAD();
 need('=');need('new');need('Array');need('<');need('int');need('>');need('(');need(')');need(';');
 need('val');need('int');const binding=name();if(binding===root||binding===selector)throw BAD();
 need('=');need(selector);need('(');need(')');need(';');
 const idx=()=>eat(binding)?null:num(),ops=[];
 while(!eat('return')){
  if(ops.length===32)throw BAD();
  const print=eat('stdio');if(print){need('.');need('println');need('(');}
  need(root);need('.');
  if(print&&eat('size'))ops.push({k:'size'});
  else if(!print&&eat('add')){need('(');ops.push({k:'add',v:num()});need(')');}
  else {need(print?'get':'set');need('(');const i=idx();
   if(print)ops.push({k:'get',i});else{need(',');ops.push({k:'set',i,v:num()});}need(')');
  }
  if(print)need(')');need(';');
 }
 need(';');need('}');if(at!==t.length||!ops.length)throw BAD();return {selected,ops};
}
const lit=v=>v.toString()+'n';
export function compileGrowingArrayV1(source,{allowStdio=false}={}){
 if(allowStdio!==true)throw Object.assign(new Error('explicit stdout grant required'),{code:'E_PERMISSION'});
 const {selected,ops}=parse(source);
 const lines=[
 'export function array_run(index,budget,print){',
 'if(typeof index!=="bigint" || index < -9223372036854775808n || index > 9223372036854775807n || !Number.isInteger(budget) || typeof print!=="function")throw new TypeError("host ABI");',
 'if(budget<8||budget>248)return 12;',
 'const cells=new BigInt64Array(31);let len=0,cap=1,base=0,used=1;',
 'function add(v){if(len===cap){const next=cap*2;if(cap===16||used+next>31||(used+next)*8>budget)return false;cells.copyWithin(used,base,base+len);cells.fill(0n,base,base+cap);base=used;used+=next;cap=next;}cells[base+len++]=v;return true;}',
 'try {'];
 for(const [k,op] of ops.entries()){
  if(op.k==='add')lines.push('if(!add('+lit(op.v)+'))return 12;');
  else if(op.k==='size')lines.push('print(BigInt(len));');
  else {
   const i='i'+k;lines.push('const '+i+'='+(op.i===null?'index':lit(op.i))+';');
   lines.push('if('+i+'<0n||'+i+'>=BigInt(len))return 10;');
   const slot='cells[base+Number('+i+')]';
   lines.push(op.k==='get'?'print('+slot+');':slot+'='+lit(op.v)+';');
  }
 }
 lines.push('return 0;}finally{cells.fill(0n);}}','export function main(print){return array_run('+lit(selected)+',248,print);}');
 return lines.join('\n')+'\n';
}
