// Internal shared emitter. Not a package export. Callers must supply a
// compiler-owned memo or a generation admitted by the trusted Node host.
// Current IR is always validated; relocation uses current numeric slots.
import {validateScalarIR} from './scalar-ir.mjs';
import {ENTRY_METERING_PRELUDE} from './entry-metering-v1.mjs';
export function emitScalarValidated(input,prior,metered,relocatable,CompileError) {
  const ir = validateScalarIR(input);
  const next=new Map();let emitted=0,reused=0;
  const fns = ir.functions;
  let occurrence=0;
  // Explicit preorder of validated expressions; independent of object key order.
  function templateShape(e,slots){
    switch(e.kind){
      case 'int':return ['int',e.value];
      case 'param':return ['param',e.index];
      case 'neg':return ['neg',templateShape(e.inner,slots)];
      case 'binary':return ['binary',e.op,templateShape(e.left,slots),templateShape(e.right,slots)];
      case 'entryProjection':return ['entryProjection',e.field,templateShape(e.first,slots),templateShape(e.second,slots)];
      case 'call':{slots.push(e.target);return ['call',e.args.map(a=>templateShape(a,slots))];}
      default:throw new CompileError('invalid scalar relocation expression');
    }
  }
  function lower(e, depth = 0) {
    if (depth > 384) throw new CompileError('expression depth limit during lowering');
    if (e.kind === 'int') return e.value + 'n';
    if (e.kind === 'param') return '_p' + e.index;
    if (e.kind === 'neg') return 'BigInt.asIntN(64,-(' + lower(e.inner, depth+1) + '))';
    if (e.kind === 'binary') {
      // Inline so programs without Integer.mod keep byte-identical output.
      if (e.op === 'mod')
        return '((a,b)=>{if(b===0n)throw new RangeError("ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit remainder by zero");const r=a%b;return r<0n?BigInt.asIntN(64,b>0n?r+b:r-b):r;})(' +
          lower(e.left, depth+1) + ',' + lower(e.right, depth+1) + ')';
      return 'BigInt.asIntN(64,(' + lower(e.left, depth+1) + ')' + e.op + '(' +
        lower(e.right, depth+1) + '))';
    }
    if (e.kind === 'entryProjection') {
      // Argument evaluation is eager and left-to-right, with no mutable
      // aggregate object or host property lookup. Both expressions lower once.
      return '((a,b)=>'+(e.field==='key'?'a':'b')+')('+
        lower(e.first, depth+1)+','+lower(e.second, depth+1)+')';
    }
    if (e.kind === 'call') {
      return '_f' + (relocatable?'@'+(++occurrence)+'@':e.target) + '(' + e.args.map(arg => lower(arg, depth+1)).join(',') + ')';
    }
    throw new CompileError('invalid IR expression');
  }
  const out = [
    '// Oreslang JS scalar subset. Signed i64 wrapping is PROVISIONAL, not proven Java parity.',
    'function _int(v){if(typeof v!=="bigint"||v<-(1n<<63n)||v>(1n<<63n)-1n)throw new TypeError("Oreslang int requires a signed i64 BigInt");return v;}',
  ];
  if(metered) out.push(...ENTRY_METERING_PRELUDE);
  fns.forEach((f,i) => {
    const slots=[i];
    const key=JSON.stringify(relocatable?['scalar-reloc-v1',metered,f.params.length,templateShape(f.body,slots)]:[metered,i,f]);
    let template=prior.get(key);
    if(template===undefined){
      occurrence=0;
      const params=f.params.map((_,j)=>'_p'+j);
      template=['function _f'+(relocatable?'@0@':i)+'('+params.join(',')+'){',...(metered?['_cooperate();']:[]),...params.map(p=>'_int('+p+');'),'return '+lower(f.body)+';','}'].join('\n');
      emitted++;
    }else reused++;
    let body=template;
    if(relocatable){
      let cursor=0;
      body=template.replace(/@(\d+)@/g,(_,id)=>{
        if(id!==String(cursor)||cursor>=slots.length)throw new CompileError('invalid scalar relocation template');
        return String(slots[cursor++]);
      });
      if(cursor!==slots.length||body.includes('@'))throw new CompileError('incomplete scalar relocation template');
    }
    next.set(key,template);out.push(body);
  });
  // String-literal export names prevent ECMAScript keyword collisions.
  fns.forEach((f,i) => {
    if (f.pub) out.push('export { _f' + i + ' as ' + JSON.stringify(f.name) + ' };');
  });
  return {code:out.join('\n')+'\n',next,emitted,reused};
}
