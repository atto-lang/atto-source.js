// INTERNAL trusted compiler implementation. Never expose a raw prior map
// through the public compile/session API. Only the private session or the
// authenticated Node cache adapter may supply prior emitted fragments.
import {validateScalarIR} from './scalar-ir.mjs';
import {CompileError} from './compile-error.mjs';
import {ENTRY_METERING_PRELUDE} from './entry-metering-v1.mjs';
export function emitValidated(input,prior,metered=false,externalCount=0,stable=false) {
  const ir = validateScalarIR(input);
  if(!Number.isSafeInteger(externalCount)||externalCount<0||externalCount>128||externalCount>=ir.functions.length||
     (externalCount&&metered)||ir.functions.slice(0,externalCount).some(f=>f.pub||f.body.kind!=='int'||f.body.value!=='0'))
    throw new CompileError('invalid external scalar slot boundary');
  const next=new Map();let emitted=0,reused=0;
  const fns = ir.functions;
  const slots = new Map(fns.map((f,i)=>[f.name,i]));
  // NUL separators are internal relocation markers, never emitted JS.
  const slot = i => stable?'\u0000'+fns[i].name+'\u0000':String(i);
  const relocate = body => {
    const parts=body.split('\u0000');
    if(parts.length%2!==1)throw new CompileError('invalid stable fragment relocation');
    for(let i=1;i<parts.length;i+=2){
      if(!slots.has(parts[i]))throw new CompileError('unknown stable fragment relocation');
      parts[i]=String(slots.get(parts[i]));
    }
    return parts.join('');
  };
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
      return '_f' + slot(e.target) + '(' + e.args.map(arg => lower(arg, depth+1)).join(',') + ')';
    }
    throw new CompileError('invalid IR expression');
  }
  const out = [
    '// Oreslang JS scalar subset. Signed i64 wrapping is PROVISIONAL, not proven Java parity.',
    'function _int(v){if(typeof v!=="bigint"||v<-(1n<<63n)||v>(1n<<63n)-1n)throw new TypeError("Oreslang int requires a signed i64 BigInt");return v;}',
  ];
  if(metered) out.push(...ENTRY_METERING_PRELUDE);
  if(externalCount){
    out.push('export function bindProvider(bindings){',
      'if(!Array.isArray(bindings)||Object.getPrototypeOf(bindings)!==Array.prototype||Object.getOwnPropertyDescriptor(bindings,"length")?.value!=='+externalCount+'||Reflect.ownKeys(bindings).length!=='+(externalCount+1)+')throw new TypeError("invalid provider bindings");');
    for(let i=0;i<externalCount;i++){
      const params=fns[i].params.map((_,j)=>'_p'+j);
      out.push('const _d'+i+'=Object.getOwnPropertyDescriptor(bindings,"'+i+'");',
        'if(!_d'+i+'||!Object.hasOwn(_d'+i+',"value")||typeof _d'+i+'.value!=="function")throw new TypeError("missing provider binding");',
        'const _b'+i+'=_d'+i+'.value;',
        'function _f'+i+'('+params.join(',')+'){return _int(_b'+i+'('+params.map(p=>'_int('+p+')').join(',')+'));}');
    }
  }
  fns.forEach((f,i) => {
    if(i<externalCount)return;
    // Names and visibility affect the rebuilt export table, not the numeric
    // function fragment. The validated body contains resolved slot indices.
    // Stable mode keys the declaration and its resolved symbolic call targets.
    // Current numeric slots are relocated at assembly, not inherited from cache.
    const key=stable?JSON.stringify(['stable-v1',metered,externalCount,f.name,f.params.length,f.body],(k,v)=>k==='target'?fns[v].name:v):JSON.stringify([metered,externalCount,i,f.params.length,f.body]);
    let body=prior.get(key);
    if(body===undefined){
      const params=f.params.map((_,j)=>'_p'+j);
      body=['function _f'+slot(i)+'('+params.join(',')+'){',...(metered?['_cooperate();']:[]),...params.map(p=>'_int('+p+');'),'return '+lower(f.body)+';','}'].join('\n');
      emitted++;
    }else reused++;
    next.set(key,body);out.push(stable?relocate(body):body);
  });
  if(externalCount){
    out.push('const api=Object.create(null);');
    fns.forEach((f,i)=>{if(f.pub)out.push('api['+JSON.stringify(f.name)+']=_f'+i+';');});
    out.push('return Object.freeze(api);','}');
    return {code:out.join('\n')+'\n',next,emitted,reused};
  }
  // String-literal export names prevent ECMAScript keyword collisions.
  fns.forEach((f,i) => {
    if (f.pub) out.push('export { _f' + i + ' as ' + JSON.stringify(f.name) + ' };');
  });
  return {code:out.join('\n')+'\n',next,emitted,reused};
}
