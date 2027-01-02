// Closed scalar tail forwarding. Validate declarations and every return
// path before specializing a literal main call into ordinary checked calls.
const bounds = new Map([
  ['never',[0,0]], ['optional',[0,1]], ['once',[1,1]],
  ['many',[0,Infinity]], ['some',[1,Infinity]]
]);

export function lowerForwarding(tokens, fail, forbidden) {
  if (!tokens.some((t,i)=>t.value==='Fnc' && tokens[i+1]?.value==='<') ||
      !tokens.some(t=>t.value==='@')) return tokens;
  let pos=0;
  const peek=()=>tokens[pos]?.value;
  const take=v=>peek()===v && (++pos>0);
  function error(reason='PROFILE') {
    const code='E_CALLBACK_'+reason;
    fail(code+' in closed callback forwarding',tokens[pos]??tokens.at(-1),code);
  }
  function need(...values) { for(const v of values) if(!take(v)) error(); }
  function name() {
    const t=tokens[pos++];
    if(t?.kind!=='id'||forbidden(t.value)||['fnc','int','return','main','val','pub','let','for','if'].includes(t.value)) error();
    return t.value;
  }
  function number() {
    const t=tokens[pos++];
    if(t?.kind!=='int'||!/^\d+$/.test(t.value)||BigInt(t.value)>9223372036854775807n) error();
    return t;
  }
  // A finite 32-bit count is exact in Number. Only the open upper
  // endpoint uses Infinity.
  function bound() {
    const t=tokens[pos++];
    if(t?.kind!=='int'||!/^\d+$/.test(t.value)||BigInt(t.value)>4294967295n) error('ANNOTATION');
    return Number(t.value);
  }
  function range() {
    const tag=name();
    if(bounds.has(tag)) return bounds.get(tag);
    if(!['exactly','between','at_least','at_most'].includes(tag)||!take('(')) error('ANNOTATION');
    const n=bound();
    let lo=n,hi=n;
    if(tag==='between') {
      if(!take(',')) error('ANNOTATION');
      hi=bound();
    } else if(tag==='at_least') hi=Infinity;
    else if(tag==='at_most') lo=0;
    else if(!n) error('ANNOTATION');
    if(!take(')')||lo>hi) error('ANNOTATION');
    return [lo,hi];
  }
  function ref() {
    const n=name();
    if(take('::')) need('ref');
    return n;
  }
  const functions=new Map(), leaves=new Map(), result=[];
  function declaration(group) {
    const slots=[], ranges=[], edges=[], names=new Map();
    do {
      need('@');
      ranges.push(range());
      while(take('@')) {
        const kind=name();
        if(kind!=='after'&&kind!=='before') error('ANNOTATION');
        need('('); const target=name(); need(')');
        edges.push([slots.length,target,kind]);
      }
      need('Fnc','<','int',',','int','>');
      const n=name();
      if(names.has(n)||slots.length>=8) error();
      names.set(n,slots.length); slots.push(n);
      need(',');
    } while(peek()==='@');
    need('int'); const x=name(); need(')',':','int','{');
    if(names.has(x)) error();
    const order=edges.map(([i,n,k])=>{
      const j=names.get(n);
      if(j===undefined||i===j) error('ORDER');
      return k==='after'?[j,i]:[i,j];
    });
    const joint=group.map(n=>names.get(n)).sort();
    if(joint.includes(undefined)||joint.length===1||new Set(joint).size!==joint.length) error();
    const contract={ranges,order,joint};
    if(peek()==='return' && tokens[pos+1]?.kind==='id' &&
        !names.has(tokens[pos+1].value) && tokens[pos+2]?.value==='(') {
      need('return'); const next=name(); need('(');
      for(const slot of slots) { if(ref()!==slot) error(); need(','); }
      need(x,')',';','}');
      return {...contract,next};
    }
    while(take('val')) {
      const n=name(); need('=');
      const i=names.get(ref()); need(';');
      if(i===undefined||names.has(n)||n===x) error();
      names.set(n,i);
    }
    function expression(loop) {
      const calls=[];
      while(names.has(peek())) {
        calls.push(names.get(name())); need('(');
        if(calls.length>32) error();
      }
      const input=take(x)?null:loop&&take(loop)?zero:number();
      for(const _ of calls) need(')');
      need(';');
      return {input,calls:calls.reverse()};
    }
    let early,threshold,loop=false,repeat=false;
    const zero={...tokens[pos],kind:'int',value:'0'};
    if(take('if')) {
      need(x,'<'); threshold=BigInt(number().value); need('{','return');
      early=expression(); need('}');
    } else if(take('for')) {
      need('(','let'); const i=name();
      if(names.has(i)||i===x) error();
      need('=','0',';',i,'<',x,';',i,'+','+',')','{','if',i,'<');
      const limit=BigInt(number().value);
      if(limit===0n) error();
      need('{');
      if(take('val')) { name(); need('='); repeat=true; }
      else need('return');
      early=expression(i); need('}','}');
      loop=true;
    }
    need('return'); const last=expression(); need('}');
    function check(calls) {
      const counts=slots.map(()=>0);
      for(const i of calls) {
        for(const [a,b] of order) if(i===b&&!counts[a]) error('ORDER');
        if(++counts[i]>ranges[i][1]) error('MAX');
      }
      if(joint.length&&joint.reduce((s,i)=>s+counts[i],0)!==1) error('GROUP');
      if(counts.some((n,i)=>n<ranges[i][0])) error('MIN');
    }
    if(early) check(repeat?[...early.calls,...last.calls]:early.calls);
    if(repeat) error(); // Non-returning loop bodies require general loop lowering.
    check(last.calls);
    return {...contract,select:v=>early&&(loop?v>0n:v<threshold)?early:last};
  }
  while(peek()!=='pub') {
    const start=pos,group=[];
    if(take('@')) {
      need('exactly_one_of','(');
      do { group.push(name()); } while(take(','));
      need(')');
    }
    need('fnc'); const symbol=tokens[pos],n=name(); need('(');
    if(functions.has(n)||leaves.has(n)) error();
    if(peek()==='@') {
      if(functions.size>=8) error();
      functions.set(n,declaration(group));
    } else {
      if(group.length) error();
      need('int'); const arg=name(); need(')',':','int','{','return');
      while(peek()!==';') {
        // Argument count and placement are checked with the whole program.
        if(take('Integer')) { need('.','div_trunc','('); continue; }
        if(!take(arg)&&!take(',')&&!take('+')&&!take('-')&&!take('*')&&!take('/')&&!take('(')&&!take(')')) number();
      }
      need(';','}');
      leaves.set(n,symbol); result.push(...tokens.slice(start,pos));
    }
  }
  let terminal;
  for(const f of functions.values()) {
    let from=f;
    const seen=new Set();
    while(from.next) {
      if(seen.has(from)) error();
      seen.add(from);
      const to=functions.get(from.next);
      if(!to||to.ranges.length!==from.ranges.length) error();
      from.ranges.forEach(([lo,hi],i)=>{
        if(to.ranges[i][0]<lo||to.ranges[i][1]>hi) error('ANNOTATION');
      });
      for(const [a,b] of from.order) if(!to.order.some(([x,y])=>x===a&&y===b)) error('ORDER');
      if(from.joint.length&&from.joint.join()!==to.joint.join()) error();
      from=to;
    }
    if(terminal&&terminal!==from) error();
    terminal=from;
  }
  const main=pos;
  need('pub','fnc','main','(',')',':','int','{','return');
  result.push(...tokens.slice(main,pos));
  const entry=functions.get(name());
  if(!entry) error();
  const open=tokens[pos]; need('(');
  const targets=entry.ranges.map(()=>{
    const fn=leaves.get(ref()); if(!fn) error(); need(','); return fn;
  });
  if(new Set(targets).size!==targets.length) error();
  const input=number(),close=tokens[pos]; need(')');
  const end=pos; need(';','}','<eof>');
  const selected=terminal.select(BigInt(input.value));
  for(const i of selected.calls.slice().reverse()) result.push(targets[i],open);
  result.push(selected.input??input);
  for(const _ of selected.calls) result.push(close);
  return result.concat(tokens.slice(end));
}
