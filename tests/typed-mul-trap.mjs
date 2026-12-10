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
fnc terminal():int { panic! new Error("terminal"); }
pub fnc panicCase():int { val r=trap! terminal(); return r.is_err()?42:r.unwrap(); }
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
  assert.throws(()=>g.panicCase(),e=>e.effect==='panic');
  assert.equal(g.recover(6n,7n),42n);
  assert.deepEqual({values,overflows,calls},{values:99,overflows:70,calls:845});
  return {values,overflows,calls,foreign:5,terminal:1,reuse:1};
}
async function main(){
  const {compileProgramV2,compileToProgramIRV2,compileProgramIRV2}=await import('../src/program-v2.mjs');
  const esm=compileProgramV2(SOURCE);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(SOURCE)))),esm);
  const g=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  console.log(JSON.stringify({source_sha256:createHash('sha256').update(SOURCE).digest('hex'),esm_sha256:createHash('sha256').update(esm).digest('hex'),...qualify(g)}));
  console.log('JS_TYPED_MUL_TRAP_PASS calls=845 values=99 overflows=70 foreign=5 terminal=1 reuse=1');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
