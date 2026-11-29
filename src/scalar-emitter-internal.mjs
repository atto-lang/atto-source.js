// Internal trusted compiler implementation; prior contains only compiler-produced
// fragments from private session memory or authenticated trusted-host receipts.
// Do not expose arbitrary prior maps through guest-facing compiler APIs.
import {validateScalarIR} from './scalar-ir.mjs';
import {CompileError} from './compile-error.mjs';
import {ENTRY_METERING_PRELUDE} from './entry-metering-v1.mjs';
export function emitValidated(input,prior,metered=false,externalCount=0) {
  const ir = validateScalarIR(input);
  if(!Number.isSafeInteger(externalCount)||externalCount<0||externalCount>128||externalCount>=ir.functions.length||
     (externalCount&&metered)||ir.functions.slice(0,externalCount).some(f=>f.pub||f.body.kind!=='int'||f.body.value!=='0'))
    throw new CompileError('invalid external scalar slot boundary');
  const next=new Map();let emitted=0,reused=0;
  const fns = ir.functions;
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
      return '_f' + e.target + '(' + e.args.map(arg => lower(arg, depth+1)).join(',') + ')';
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
    const key=JSON.stringify([metered,externalCount,i,f.params.length,f.body]);
    let body=prior.get(key);
    if(body===undefined){
      const params=f.params.map((_,j)=>'_p'+j);
      body=['function _f'+i+'('+params.join(',')+'){',...(metered?['_cooperate();']:[]),...params.map(p=>'_int('+p+');'),'return '+lower(f.body)+';','}'].join('\n');
      emitted++;
    }else reused++;
    next.set(key,body);out.push(body);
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
