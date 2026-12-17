// INTERNAL trusted compiler implementation. Never expose a raw prior map
// through the public compile/session API. Only the private session or the
// authenticated Node cache adapter may supply prior emitted fragments.
import {validateScalarIR} from './scalar-ir.mjs';
import {CompileError} from './compile-error.mjs';
import {ENTRY_METERING_PRELUDE} from './entry-metering-v1.mjs';
export function emitValidated(input,prior,metered=false,externalCount=0,symbolic=false,relocatable=false) {
  const ir = validateScalarIR(input);
  if(!Number.isSafeInteger(externalCount)||externalCount<0||externalCount>128||externalCount>=ir.functions.length||
     (externalCount&&metered)||ir.functions.slice(0,externalCount).some(f=>f.pub||f.body.kind!=='int'||f.body.value!=='0'))
    throw new CompileError('invalid external scalar slot boundary');
  if(symbolic&&(metered||externalCount))throw new CompileError('symbolic session requires closed trusted scalar profile');
  const next=new Map();let emitted=0,reused=0;
  const fns = ir.functions;
  if(relocatable && externalCount) throw new CompileError('relocatable session requires closed scalar IR');
  const slotByName = relocatable ? new Map(fns.map((f,i)=>[f.name,i])) : null;
  const numericReference = slot => '_f' + slot;
  // Placeholder 0 is the definition; calls receive preorder occurrence IDs.
  let occurrence=0;
  const markedReference = slot => '_f@' + (occurrence++) + '@';
  function lower(e, depth = 0, reference = numericReference) {
    if (depth > 384) throw new CompileError('expression depth limit during lowering');
    if (e.kind === 'int') return e.value + 'n';
    if (e.kind === 'param') return '_p' + e.index;
    if (e.kind === 'neg') return 'BigInt.asIntN(64,-(' + lower(e.inner, depth+1, reference) + '))';
    if (e.kind === 'binary') {
      // Inline so programs without Integer.mod keep byte-identical output.
      if (e.op === 'mod')
        return '((a,b)=>{if(b===0n)throw new RangeError("ORES_I64_DIVISION_BY_ZERO: checked signed 64-bit remainder by zero");const r=a%b;return r<0n?BigInt.asIntN(64,b>0n?r+b:r-b):r;})(' +
          lower(e.left, depth+1, reference) + ',' + lower(e.right, depth+1, reference) + ')';
      return 'BigInt.asIntN(64,(' + lower(e.left, depth+1, reference) + ')' + e.op + '(' +
        lower(e.right, depth+1, reference) + '))';
    }
    if (e.kind === 'entryProjection') {
      // Argument evaluation is eager and left-to-right, with no mutable
      // aggregate object or host property lookup. Both expressions lower once.
      return '((a,b)=>'+(e.field==='key'?'a':'b')+')('+
        lower(e.first, depth+1, reference)+','+lower(e.second, depth+1, reference)+')';
    }
    if (e.kind === 'call') {
      return reference(e.target) + '(' + e.args.map(arg => lower(arg, depth+1, reference)).join(',') + ')';
    }
    throw new CompileError('invalid IR expression');
  }
  function fragment(f,i,reference) {
    const params=f.params.map((_,j)=>'_p'+j);
    return ['function '+reference(i)+'('+params.join(',')+'){',...(metered?['_cooperate();']:[]),...params.map(p=>'_int('+p+');'),'return '+lower(f.body,0,reference)+';','}'].join('\n');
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
    if(symbolic){
      // Names and visibility affect the rebuilt export table, not the numeric
      // function fragment. The validated body contains resolved slot indices.
      // Symbolic templates live only in the opt-in private in-memory session.
      // All source and IR checks still execute before this branch.
      const slots=[i], ordinals=new Map();
      const key=JSON.stringify(['symbolic-v1',f.name,f.params.length,
        JSON.stringify(f.body,(k,v)=>{
          if(k!=='target')return v;
          if(!ordinals.has(v)){ordinals.set(v,slots.length);slots.push(v);}
          return fns[v].name;
        })]);
      let body=prior.get(key);
      if(body===undefined){
        const params=f.params.map((_,j)=>'_p'+j);
        const symReference=t=>'@'+ordinals.get(t)+'@';
        body=['function @0@('+params.join(',')+'){',...(metered?['_cooperate();']:[]),...params.map(p=>'_int('+p+');'),'return '+lower(f.body,0,symReference)+';','}'].join('\n');
        emitted++;
      }else reused++;
      next.set(key,body);
      // No user text or export names occur in validated scalar fragments;
      // the @ordinal@ markers are introduced solely at symbolic label sites.
      out.push(body.replace(/@(\d+)@/g,(_,n)=>'_f'+slots[Number(n)]));
      return;
    }
    if(relocatable){
      // Only validated scalar call targets become symbolic names. The
      // template originates from internal lowering or the trusted authenticated cache.
      const key=JSON.stringify([metered,f.name,f.params.length,f.body],function(k,v){
        return k==='target'&&this.kind==='call' ? fns[v].name : v;
      });
      let template=prior.get(key);
      if(template===undefined){
        const names=[];
        const reference=slot=>{names.push(fns[slot].name);return '\0';};
        const chunks=fragment(f,i,reference).split('\0');
        template={chunks,names};
        emitted++;
      }else reused++;
      // Use structured chunks, not replacement of source identifiers.
      const {chunks,names}=template;
      let body=chunks[0];
      for(let j=0;j<names.length;j++){
        const slot=slotByName.get(names[j]);
        if(slot===undefined)throw new CompileError('unresolved scalar relocation');
        body+=numericReference(slot)+chunks[j+1];
      }
      next.set(key,template);out.push(body);return;
    }
    // validateScalarIR canonicalizes call records with target before args.
    // Its JSON preorder therefore agrees with lowering's expression preorder.
    // Current validated slots, not historical call identities, bind each use.
    const slots=[i];
    const shape=JSON.stringify(f.body,function(name,value){
      if(name==='target'&&this.kind==='call'){slots.push(value);return slots.length-1;}
      return value;
    });
    const key=JSON.stringify(['scalar-reloc-v1',metered,externalCount,f.params.length,shape]);
    let template=prior.get(key);
    if(template===undefined){
      occurrence=0;
      template=fragment(f,i,markedReference);
      emitted++;
    }else reused++;
    // All generated @ markers must occur exactly once in order. Validated IR
    // cannot introduce literal @ characters into generated function bodies.
    let cursor=0;
    const body=template.replace(/@(\d+)@/g,(_,id)=>{
      if(id!==String(cursor)||cursor>=slots.length)throw new CompileError('invalid scalar relocation template');
      return String(slots[cursor++]);
    });
    if(cursor!==slots.length||body.includes('@'))throw new CompileError('incomplete scalar relocation template');
    next.set(key,template);out.push(body);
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
