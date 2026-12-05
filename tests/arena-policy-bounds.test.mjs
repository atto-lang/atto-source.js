// Compile the pinned Atto policies; no host policy substitution.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compileProgramV2} from '../src/program-v2.mjs';
const pins=[
 ['stdlib/policy/core/arena_limits.atto','5928e893a2ce1baadb0376a4ccb14f63249f77d4'],
 ['stdlib/policy/alloc/arena_lifecycle.atto','e4795c6d4bd561be3d913cdc617d103d0e2828c8']
];
const source=pins.map(([path,pin])=>{
 const bytes=readFileSync(new URL('../'+path,import.meta.url));
 assert.equal(createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex'),pin);
 return bytes.toString('utf8');
}).join('\n');
export function verifyArenaPolicyBounds(api){
 const M=(1n<<63n)-1n,L=-(1n<<63n);
 const values=[L,-1n,0n,1n,M],flags=[false,true];
 const counts={quiescence:0,release:0,alignment:0,padding:0,reservation:0,generation:0};
 function check(group,actual,expected){if(actual!==expected)throw Error(group+': '+actual+' != '+expected);counts[group]++;}
 for(const a of values)for(const b of values)for(const c of values)for(const d of values)for(const e of values){
  const args=[a,b,c,d,e],zero=args.every(x=>x===0n);
  check('quiescence',api.arena_quiescent(...args),zero);
  for(const sealed of flags)for(const dropped of flags)check('release',api.arena_can_free(sealed,dropped,...args),sealed&&dropped&&zero);
 }
 const legal=Array.from({length:63},(_,i)=>1n<<BigInt(i));
 const alignments=[...legal,L,-1n,0n,3n,5n,M];
 for(const a of alignments){
  const valid=legal.includes(a);
  check('alignment',api.arena_alignment_valid(a),valid);
  const cursors=valid?[L,-1n,0n,1n,a-1n,a,a+1n,M-a,M-1n,M]:values;
  for(const c of cursors){
   const aligned=valid&&c>=0n?((c+a-1n)/a)*a:-1n;
   check('padding',api.arena_padding(c,a),aligned<0n?-1n:aligned-c);
   for(const n of [L,-1n,0n,1n,valid?a:2n,M]){
    const end=n===0n?c:aligned+n;
    for(const q of [L,-1n,0n,c,M,end>=0n&&end<=M?end:M,end>0n&&end<=M?end-1n:M]){
     const expected=valid&&c>=0n&&n>=0n&&q>=c&&end<=q?end:-1n;
     check('reservation',api.arena_end_offset(c,n,a,q),expected);
    }
   }
  }
 }
 for(const g of [L,-1n,0n,1n,2n,M-1n,M])for(const cap of [L,-1n,0n,1n,2n,M-1n,M])
  check('generation',api.arena_next_generation(g,cap),g>=1n&&cap>=2n&&g<cap?g+1n:-1n);
 return counts;
}

test('actual emitted arena policy matches widened arithmetic and lifecycle corpus',async()=>{
 const esm=compileProgramV2(source);
 assert.equal(compileProgramV2(source),esm);
 const api=await import('data:text/javascript,'+encodeURIComponent(esm));
 const result=verifyArenaPolicyBounds(api);
 assert.deepEqual(result,{quiescence:3125,release:12500,alignment:69,padding:660,reservation:27720,generation:49});
 for(const [name,value] of [['arena_can_free',true],['arena_padding',0n],['arena_end_offset',0n],['arena_next_generation',1n]])
  assert.throws(()=>verifyArenaPolicyBounds({...api,[name]:()=>value}));
 console.log('ARENA_POLICY_BOUNDS_ESM_PASS comparisons=44123 mutants=4 physical_release=NOT_PROVEN');
});
