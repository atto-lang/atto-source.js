// Build-time, bounded modular regions. Each invocation requires private slots
// initialized to canonical unsigned values. The certificate covers only rows.
const maxBytes=11+256*6;
const dual={a:'s',s:'a',x:'x',w:'w'};
const digits=n=>String(n).padStart(2,'0');
const row=({op,d,s})=>op+digits(d)+digits(s)+'\n';
function requireValid(ok) {
  if (!ok) throw new TypeError('RIR2 invalid region');
}

function emit(name,width,steps) {
  const lines=steps.map(({op,d,s})=>{
    const a='r['+d+']', b='r['+s+']';
    if (op==='w') return '{const t='+a+';'+a+'='+b+';'+b+'=t;}';
    return a+'=BigInt.asUintN('+width+','+a+({a:'+',s:'-',x:'^'})[op]+b+');';
  });
  return 'export function '+name+'(r){\n'+lines.join('\n')+'\n}\n';
}

export function lowerRir2(bytes) {
  requireValid(bytes instanceof Uint8Array && bytes.length>=17 &&
               bytes.length<=maxBytes && (bytes.length-11)%6===0);
  const text=String.fromCharCode(...new Uint8Array(bytes));
  const header=/^RIR2 (08|16|32|64) (0[2-9]|1[0-6])\n/.exec(text);
  requireValid(header);
  const width=Number(header[1]), count=Number(header[2]);
  const steps=[];
  for(let i=11;i<text.length;i+=6) {
    const item=/^([asxw])([0-9]{2})([0-9]{2})\n$/.exec(text.slice(i,i+6));
    requireValid(item);
    const d=Number(item[2]), s=Number(item[3]);
    requireValid(d<count && s<count && d!==s);
    steps.push({op:item[1],d,s});
  }
  const backward=steps.slice().reverse().map(({op,d,s})=>({op:dual[op],d,s}));
  return {certificate:'INV2'+text.slice(4,11)+backward.map(row).join(''),
          module:emit('forward',width,steps)+emit('inverse',width,backward)};
}

// Trusted typed compiler records. Physical IDs are a permutation of 0..n-1.
// Copy scalar initializers into new private storage, never accept host views.
// Explicit modular types avoid silently relaxing checked source arithmetic.
export function lowerOwnedRegion(slots,steps) {
  requireValid(Array.isArray(slots) && slots.length>=2 && slots.length<=16 &&
               Array.isArray(steps) && steps.length>=1 && steps.length<=256);
  const byName=new Map(), used=new Set(), initial=new BigUint64Array(slots.length);
  const type=slots[0]?.type;
  requireValid(['mod8','mod16','mod32','mod64'].includes(type));
  const width=Number(type.slice(3)), limit=1n<<BigInt(width);
  for(let i=0;i<slots.length;i++) {
    const {name,id,type:kind,ownership,mutable,value}=slots[i];
    requireValid(typeof name==='string' && /^[a-z_][a-z_0-9]{0,63}$/.test(name) &&
      !byName.has(name) && Number.isInteger(id) && id>=0 && id<slots.length &&
      !used.has(id) && kind===type && ownership==='owned' && typeof mutable==='boolean' &&
      typeof value==='bigint' && value>=0n && value<limit);
    byName.set(name,{id,mutable});
    used.add(id);
    initial[id]=value;
  }
  let rir='RIR2 '+digits(width)+' '+digits(slots.length)+'\n';
  for(let i=0;i<steps.length;i++) {
    const {op,dst,src}=steps[i];
    const a=byName.get(dst), b=byName.get(src);
    requireValid(typeof op==='string' && Object.hasOwn(dual,op) &&
                 a?.mutable && b && a.id!==b.id && (op!=='w' || b.mutable));
    rir+=row({op,d:a.id,s:b.id});
  }
  return {rir,initial,...lowerRir2(new TextEncoder().encode(rir))};
}
