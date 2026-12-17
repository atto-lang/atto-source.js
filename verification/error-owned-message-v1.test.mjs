import assert from 'node:assert/strict';
import {OwnedErrors} from './error-owned-message-v1.mjs';
let accepted=0,rejected=0;
for(let x=0;x<256;x++)for(let y=0;y<256;y++){
  const a=new OwnedErrors(),msg=Uint8Array.of(x,y),t=a.allocate(0,msg);
  const expected=(x<128&&y<128)||(x>=194&&x<=223&&y>=128&&y<=191);
  assert.equal(t!==null,expected);
  if(t){accepted++;assert.deepEqual(a.read(t),msg);assert(a.release(t));}else rejected++;
  assert(a.zeroed());
}
const enc=new TextEncoder(),a=new OwnedErrors();
for(const s of ['', 'a','é','🙂','a\0b','\ud7ff','\u{10ffff}','12345678']){
  const msg=enc.encode(s),t=a.allocate(0,msg);assert(t);assert.deepEqual(a.read(t),msg);assert(a.release(t));assert(a.zeroed());
}
for(const raw of [[192,128],[237,160,128],[244,144,128,128],[224,128,128],[240,128,128,128],[226,130],Array(9).fill(65)]){
  assert.equal(a.allocate(0,Uint8Array.from(raw)),null);assert(a.zeroed());
}
const input=enc.encode('abcd'),owner=a.allocate(0,input);input.fill(90);
const pending=a.pin(owner,1),sibling=a.allocate(2,enc.encode('same'));
const read=a.read(pending);read.fill(0);assert.deepEqual(a.read(pending),enc.encode('abcd'));
assert.equal(a.settle(pending,3,[owner,owner]),null);assert.equal(a.settle(pending,3,[pending]),null);
assert.deepEqual(a.read(owner),enc.encode('abcd'));assert.deepEqual(a.read(sibling),enc.encode('same'));
const out=a.settle(pending,3,[owner,sibling]);assert(out);assert.deepEqual(a.read(out),enc.encode('abcd'));assert.equal(a.read(owner),null);assert.equal(a.read(sibling),null);assert(a.release(out));assert(a.zeroed());
let old=null;const foreign=new OwnedErrors().allocate(0,enc.encode('x'));
for(let i=0;i<10000;i++){
  const msg=enc.encode(i%2?'x':'12345678'),t=a.allocate(0,msg),p=a.pin(t,1);assert(a.release(t));assert.deepEqual(a.read(p),msg);assert.equal(a.read(old),null);assert.equal(a.read(foreign),null);assert(a.release(p));assert(a.zeroed());old=p;
}
console.log(`PASS accepted=${accepted} rejected=${rejected} reuse=10000`);
