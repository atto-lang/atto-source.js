// Explicit bounded guest profile. Reuse program-v2 tokenization without
// changing its default IR or accepting arbitrary JS identifiers in output.
import {tokenizeCountedProfileSource} from './program-v2.mjs';

export function compileBoundedFP64(source) {
  const tokens=tokenizeCountedProfileSource(source);
  let pos=0, nodes=0;
  const peek=()=>tokens[pos];
  function fail(code='E_LAYOUT_SYNTAX'){
    throw new SyntaxError(code+' at token '+pos);
  }
  function eat(value){
    if(peek()?.value!==value || !['sym','id'].includes(peek().kind))return false;
    pos++;return true;
  }
  function need(value){if(!eat(value))fail();}
  function integer(){
    const sign=eat('-')?-1n:1n;
    if(peek()?.kind!=='int')fail('E_LAYOUT_TYPE');
    const n=sign*BigInt(tokens[pos++].value.replaceAll('_',''));
    if(BigInt.asIntN(64,n)!==n)fail('E_LAYOUT_TYPE');
    return n;
  }
  function literal(){
    const neg=eat('-');
    if(peek()?.kind!=='float')fail('E_LAYOUT_TYPE');
    const n=Number(tokens[pos++].value);
    if(!Number.isFinite(n))fail('E_LAYOUT_TYPE');
    return (neg?'-':'')+String(n);
  }
  eat('pub');need('fnc');const probe=eat('probe');
  if(!probe)need('main');
  need('(');
  let selector;
  const reserved=new Set(['_','pub','fnc','return','val','if','do','then','fi','else','let','const','true','false','for','while','int','float','void','eq','neq']);
  if(probe){
    need('int');
    if(peek()?.kind!=='id'||reserved.has(peek().value))fail('E_RESERVED');
    selector=tokens[pos++].value;
  }
  need(')');
  if(!eat(':'))need('->');
  for(const word of ['int','{','val','Array','<','float','>'])need(word);
  if(peek()?.kind!=='id')fail();
  const owner=tokens[pos++].value;
  if(reserved.has(owner))fail('E_RESERVED');
  need('=');need('[');
  if(owner===selector)fail('E_RESERVED');
  const cells=[];
  while(!eat(']')){
    if(cells.length===256)fail('E_SOURCE_LIMIT');
    cells.push(literal());
    if(!eat(',')){need(']');break;}
  }
  need(';');
  function cell(read){
    need(owner);
    const getter=read&&eat('.');
    if(getter){need('get');need('(');}else need('[');
    if(probe && eat(selector)){
      need(getter?')':']');
      return 'buf[checked(i)]';
    }
    const i=integer();
    need(getter?')':']');
    if(i<0n||i>=BigInt(cells.length))fail('E_LAYOUT_BOUNDS');
    return 'buf['+i+']';
  }
  function spend(){if(++nodes>128)fail('E_SOURCE_LIMIT');}
  function expr(depth=0,min=0){
    if(depth>=32)fail('E_SOURCE_LIMIT');
    spend();
    let left;
    if(eat('-'))left='(-'+expr(depth+1,3)+')';
    else if(eat('(')){left=expr(depth+1);need(')');}
    else if(peek()?.value===owner)left=cell(true);
    else left=literal();
    while(peek()?.kind==='sym'){
      const op=peek().value;
      const prec=op==='*'?2:op==='+'||op==='-'?1:0;
      if(!prec||prec<min)break;
      spend();pos++;
      left='('+left+' '+op+' '+expr(depth+1,prec+1)+')';
    }
    return left;
  }
  const out=[probe?'export function probe(i){':'export function main(){'];
  if(probe){
    out.push("if(typeof i!=='bigint'||BigInt.asIntN(64,i)!==i)throw new TypeError('E_LAYOUT_TYPE');");
    out.push("function checked(n){if(n<0n||n>="+cells.length+"n)throw new RangeError('E_LAYOUT_BOUNDS');return Number(n);}");
  }
  out.push('const buf=new Float64Array(['+cells.join(',')+']);');
  let count=0;
  while(!eat('return')){
    if(++count>1024)fail('E_SOURCE_LIMIT');
    nodes=0;
    const prefix=eat('do');
    if(prefix||eat('if')){
      if(prefix)need('if');
      const left=expr();
      const op=eat('neq')||eat('!=')?'!==':eat('eq')||eat('==')?'===':fail();
      const right=expr();
      const braced=!prefix&&eat('{');
      // Keep bare 'then' for callers of the migration-compatible profile.
      if(prefix||(!braced&&!eat('do')))need('then');
      need('return');
      out.push('if('+left+op+right+')return '+integer()+'n;');
      need(';');need(braced?'}':'fi');
    }else{
      const dst=cell(false);need('=');
      out.push(dst+'='+expr()+';');need(';');
    }
  }
  out.push('return '+integer()+'n;}');need(';');need('}');
  if(peek()?.kind!=='eof')fail();
  return out.join('\n');
}
