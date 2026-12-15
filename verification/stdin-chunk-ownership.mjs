import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const enc=new TextEncoder();
async function verify(Provider){
  let calls=0;
  const oversized=enc.encode('a\n123456789');
  Object.defineProperty(oversized,'length',{value:1});
  const source={ [Symbol.asyncIterator](){return this;}, async next(){calls++;return {done:false,value:oversized};} };
  const bounded=new Provider(source,8,4);
  await assert.rejects(bounded.read(),{code:'CHUNK_QUOTA_OR_TYPE'});
  await assert.rejects(bounded.read(),{code:'CHUNK_QUOTA_OR_TYPE'});
  assert.equal(calls,1);
  const impostor=Object.setPrototypeOf(new Uint16Array([10]),Uint8Array.prototype);
  async function* wrongType(){yield impostor;}
  await assert.rejects(new Provider(wrongType(),8,4).read(),{code:'CHUNK_QUOTA_OR_TYPE'});
  let reads=0;
  const once={ [Symbol.asyncIterator](){return this;}, async next(){return {done:false,get value(){reads++;return reads===1?enc.encode('x\n'):oversized;}};} };
  assert.equal(await new Provider(once,8,4).read(),'x');
  assert.equal(reads,1);
  const backing=new Uint8Array(1024);backing.set(enc.encode('a\nb\n'),500);
  async function* chunks(){yield backing.subarray(500,504);}
  const p=new Provider(chunks(),8,4);
  assert.equal(await p.read(),'a');backing.fill(90);
  assert.equal(await p.read(),'b');assert.equal(await p.read(),null);assert.equal(await p.read(),null);
  let release;const gate=new Promise(r=>release=r);
  async function* waiting(){await gate;yield enc.encode('q\n');}
  const busy=new Provider(waiting(),8,4),first=busy.read();
  await assert.rejects(busy.read(),{code:'READ_BUSY'});release();
  assert.equal(await first,'q');assert.equal(await busy.read(),null);
  console.log('PASS intrinsic chunk quota, single getter, snapshot ownership, sticky failure, concurrent read');
}
for(const path of process.argv.slice(2)) await verify((await import(pathToFileURL(path))).StdinLineProvider);
