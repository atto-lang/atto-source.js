// A fresh, nonescaping object with one integer field can be represented by
// the ordered expression of its writes. Keep the original arithmetic tokens
// for checked evaluation by the normal scalar pipeline.
export function lowerClosedReceiver(p,fail) {
  const ts=p.tokens;
  if (!['define','class',null,'as','let','int',null,'=',null,';'].every(
    (v,i)=>v===null||ts[i]?.value===v)) return ts;
  const start=ts[10]?.value==='pub'?11:10;
  if (!['(','mut','self',')','('].every((v,i)=>ts[start+1+i]?.value===v)) return ts;

  if(ts.some(t=>!['id','sym','int','eof'].includes(t.kind))) fail('unsupported receiver token');
  const expect=(...words)=>words.forEach(w=>p.expect(w));
  function name() {
    const id=p.classIdentifier();
    if (id==='self'||id==='main') fail('reserved receiver identifier',ts[p.i-1]);
    return id;
  }
  function literal() {
    if(p.peek().kind!=='int') fail('expected integer literal',p.peek());
    return ts[p.i++];
  }
  expect('define','class');
  const type=name();
  expect('as','let','int');
  const field=name();
  expect('=');
  const initial=literal();
  expect(';');
  const visible=p.eat('pub'), writer=name();
  expect('(','mut','self',')','(','int');
  const arg=name();
  expect(')',':','void','{','self','.',field,'=','self','.',field);
  const op=p.peek();
  if(!p.eat('+')&&!p.eat('-')) fail('expected scalar update',op);
  expect(arg,';','return',';','}','pub');
  const reader=name();
  if(new Set([field,writer,reader]).size!==3) fail('duplicate receiver member',p.peek());
  expect('(',')',':','int','{','return','self','.',field,';','}','end');
  const begin=p.i;
  expect('pub','fnc','main','(',')',':','int','{');
  const out=ts.slice(begin,p.i);
  expect('let');
  const mutable=p.eat('mut');
  expect(type);
  const local=name();
  expect('=','new',type,'(',')',';');
  const expr=[initial];
  while(p.peek().value===local) {
    expect(local,'.',writer,'(');
    if(!visible) fail('E_RECEIVER_PRIVATE: inaccessible writer',p.peek());
    if(!mutable) fail('E_RECEIVER_MUT: immutable binding',p.peek());
    if(p.peek().value===')') fail('E_RECEIVER_ARITY: expected one argument',p.peek());
    expr.push(op,literal());
    if(p.peek().value===',') fail('E_RECEIVER_ARITY: expected one argument',p.peek());
    expect(')',';');
    if(expr.length>33) fail('closed receiver update limit',p.peek());
  }
  out.push(p.peek(),...expr);
  expect('return',local,'.',reader,'(',')');
  const suffix=p.i;
  expect(';','}');
  if(p.peek().kind!=='eof') fail('unexpected declaration after main',p.peek());
  return out.concat(ts.slice(suffix));
}
