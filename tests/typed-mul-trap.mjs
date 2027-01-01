import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n;
const edges=[MIN,MIN+1n,-3037000500n,-3037000499n,-2n,-1n,0n,1n,2n,3037000499n,3037000500n,MAX-1n,MAX];
export const SOURCE=`fnc product(int a,int b):int { return a*b; }
pub fnc plain(int a,int b):int { return product(a,b); }
pub fnc classify(int a,int b):int { val r=trap! product(a,b); return r.is_err()?1:0; }
pub fnc recover(int a,int b):int { val r=trap! product(a,b); return r.is_err()?42:r.unwrap(); }
pub fnc unwrap(int a,int b):int { val r=trap! product(a,b); return r.unwrap(); }
pub fnc nested(int a,int b):int { val r=trap! product(a,b); val s=trap! r; return s.is_err()?42:s.unwrap(); }
fnc sequence(int a,int b,int d):int { return product(a,b)/d; }
pub fnc sequence_plain(int a,int b,int d):int { return sequence(a,b,d); }
pub fnc sequence_unwrap(int a,int b,int d):int { val r=trap! sequence(a,b,d); return r.unwrap(); }
pub fnc sequence_recover(int a,int b,int d):int { val r=trap! sequence(a,b,d); return r.is_err()?42:r.unwrap(); }
fnc terminal():int { panic! new Error("terminal"); }
pub fnc panic_case():int { val r=trap! terminal(); return r.is_err()?42:r.unwrap(); }
`;
const overflow=e=>e instanceof RangeError&&e.name==='ArithmeticOverflowError'&&e.code==='integer_overflow'&&e.abiCode===65537&&Object.isFrozen(e);
const unwrapError=e=>e instanceof Error&&e.name==='ResultUnwrapError'&&overflow(e.cause)&&Object.isFrozen(e);
export function qualify(g){
  let values=0,overflows=0,calls=0;
  for(const a of edges)for(const b of edges){
    const p=a*b,ok=p>=MIN&&p<=MAX;
    if(ok){assert.equal(g.plain(a,b),p);assert.equal(g.unwrap(a,b),p);values++;}
    else{assert.throws(()=>g.plain(a,b),overflow);assert.throws(()=>g.unwrap(a,b),unwrapError);overflows++;}
    assert.equal(g.classify(a,b),ok?0n:1n);
    assert.equal(g.recover(a,b),ok?p:42n);
    assert.equal(g.nested(a,b),ok?p:42n);
    calls+=5;
  }
  for(const name of ['plain','classify','recover','unwrap','nested'])assert.throws(()=>g[name](1,2n),TypeError);
  assert.throws(()=>g.panic_case(),e=>e.effect==='panic');
  assert.equal(g.recover(6n,7n),42n);
  assert.deepEqual({values,overflows,calls},{values:99,overflows:70,calls:845});
  return {values,overflows,calls,foreign:5,terminal:1,reuse:1};
}
const zero=e=>e instanceof RangeError&&e.name==='DivisionByZeroError'&&e.code==='division_by_zero'&&e.abiCode===65538&&Object.isFrozen(e);
function qualifySequence(g){
  const counts={normal:0,mulOverflow:0,divideZero:0,divideOverflow:0};
  for(const a of edges)for(const b of edges)for(const d of edges){
    const p=a*b;
    let value,category;
    // Mathematical oracle deliberately checks the first operation before division.
    if(p<MIN||p>MAX)category='mulOverflow';
    else if(d===0n)category='divideZero';
    else if(p===MIN&&d===-1n)category='divideOverflow';
    else{category='normal';value=p/d;}
    counts[category]++;
    if(category==='normal'){
      assert.equal(g.sequence_plain(a,b,d),value);
      assert.equal(g.sequence_unwrap(a,b,d),value);
      assert.equal(g.sequence_recover(a,b,d),value);
    }else{
      const error=category==='divideZero'?zero:overflow;
      assert.throws(()=>g.sequence_plain(a,b,d),error);
      assert.throws(()=>g.sequence_unwrap(a,b,d),e=>e.name==='ResultUnwrapError'&&Object.isFrozen(e)&&error(e.cause));
      // trap! catches either arithmetic category; this is NOT a typed catch.
      assert.equal(g.sequence_recover(a,b,d),42n);
    }
  }
  assert.equal(Object.values(counts).reduce((a,b)=>a+b,0),2197);
  assert.ok(Object.values(counts).every(n=>n>0));
  // Explicit first-failure witness: overflow must win over zero divisor.
  assert.throws(()=>g.sequence_plain(MAX,2n,0n),overflow);
  return counts;
}
async function main(){
  const {compileProgramV2,compileToProgramIRV2,compileProgramIRV2}=await import('../src/program-v2.mjs');
  const esm=compileProgramV2(SOURCE);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(SOURCE)))),esm);
  const g=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  console.log(JSON.stringify({source_sha256:createHash('sha256').update(SOURCE).digest('hex'),esm_sha256:createHash('sha256').update(esm).digest('hex'),...qualify(g)}));
  console.log(JSON.stringify({sequence:qualifySequence(g)}));
  console.log('JS_CHECKED_SEQUENCE_TRAP_PASS calls=6591 triples=2197');
  console.log('JS_TYPED_MUL_TRAP_PASS calls=845 values=99 overflows=70 foreign=5 terminal=1 reuse=1');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
