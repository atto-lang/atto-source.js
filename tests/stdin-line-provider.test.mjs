import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {StdinLineProvider} from '../src/stdin-line-provider.mjs';
import {StdinLeaseHost} from '../src/stdin-lease-host.mjs';
const enc=new TextEncoder();
async function* chunks(parts) { for(const part of parts)yield part; }
async function collect(p){const lines=[];for(;;){const s=await p.read();if(s===null)return lines;lines.push(s);}}
export async function verify(Provider,Host) {
  const input=enc.encode("\uFEFF😀\r\n\nA\0B\nlast\r");
  const expected=["\uFEFF😀","","A\0B","last\r"];
  // All two-cut partitions, including cuts within UTF-8 and CR/LF pairs.
  let count=0;
  for(let a=0;a<=input.length;a++)for(let b=a;b<=input.length;b++){
    const p=new Provider(chunks([input.subarray(0,a),input.subarray(a,b),input.subarray(b)]),8);
    assert.deepEqual(await collect(p),expected);assert.equal(await p.read(),null);count++;
  }
  for(const [data,limit,code] of [[Uint8Array.of(0xff,10),4,"INVALID_UTF8"],[enc.encode("12345\n"),4,"RECORD_QUOTA"],[enc.encode("1234\r"),4,"RECORD_QUOTA"],[enc.encode("1234\rx"),4,"RECORD_QUOTA"]]){
    const p=new Provider(chunks([data]),limit);
    await assert.rejects(p.read(),{code});await assert.rejects(p.read(),{code});
  }
  assert.deepEqual(await collect(new Provider(chunks([enc.encode("1234\r\n")]),4)),["1234"]);
  const over=new Provider(chunks([enc.encode("12345")]),8,4);
  await assert.rejects(over.read(),{code:"CHUNK_QUOTA_OR_TYPE"});
  let release;const gate=new Promise(r=>release=r);
  const gated=new Provider((async function*(){await gate;yield enc.encode("first\n");})());
  const host=new Host(()=>gated.read());
  const a=host.claim("read").token,pending=host.read(a);
  for(let i=0;i<12;i++)await Promise.resolve();
  assert.equal(host.cancel(a),true);assert.equal((await pending).code,"CANCELLED");
  const b=host.claim("read").token,next=host.read(b);release();
  assert.deepEqual(await next,{ok:true,value:"first"});
  const c=host.claim("read").token;assert.deepEqual(await host.read(c),{ok:true,value:null});
  await host.revoke();
  // Actual OS pipe: child writes byte fragments (OS may coalesce them).
  const child=spawn(process.execPath,["-e","process.stdout.write(Buffer.from([240,159]));process.stdout.write(Buffer.from([152,128,13,10,10,120]));"],{stdio:["ignore","pipe","inherit"]});
  const exit=once(child,"close");
  const actual=new Provider(child.stdout);
  assert.deepEqual(await collect(actual),["😀","","x"]);
  assert.deepEqual(await exit,[0,null]);
  console.log("PASS stdin framing: "+count+" chunk partitions, checked errors, cancellation handoff and real OS pipe");
}
test("bounded stdin framing",{timeout:10000},()=>verify(StdinLineProvider,StdinLeaseHost));
