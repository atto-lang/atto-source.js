import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {createMutationFence} from './mutation-fence-js.mjs';
const g=createMutationFence(),md=createHash('sha256'),b=Buffer.alloc(8+260*8),sentinel=0x5555555555555555n;let steps=0;
const identity=(d,generation)=>({domain:new Uint8Array(16).fill(d),generation:BigInt(generation)});
for(const line of (await readFile(process.argv[2],'utf8')).trim().split('\n')){const [d,gen,op,args,rc,words]=JSON.parse(line),x=identity(d,gen);const [r,out]=g.call(x,op,args.map(BigInt));assert.equal(r,rc);assert.deepEqual(out,words.map(BigInt));b.writeBigInt64LE(BigInt(r));for(let i=0;i<260;i++)b.writeBigUInt64LE(i<out.length?out[i]:sentinel,8+i*8);md.update(b);steps++;if(steps===1){assert.equal(g.bind(x),1);assert.equal(g.bind(identity(d,gen+1)),0);x.domain[0]=8;}}
const digest=md.digest('hex');assert.equal(steps,59137);assert.equal(digest,'98cc0918ff12e50710d44ce939342d4fae53c4d87c2ee752f122170ca37d0b9c');console.log('MUTATION_FENCE_JS_PASS',steps,digest);
// Match native error precedence for the reserved zero deployment domain.
const edge=createMutationFence(),zero=identity(0,12),good=identity(7,12),args=[0n,0n,0n,0n,0n];
assert.equal(edge.call(zero,18,args)[0],-4);assert.equal(edge.bind(zero),-1);assert.equal(edge.bind(good),1);assert.equal(edge.call(zero,18,args)[0],-3);
assert.equal(edge.call(good,18,args)[0],1);console.log('MUTATION_FENCE_JS_EDGE_PASS zero-domain precedence');
