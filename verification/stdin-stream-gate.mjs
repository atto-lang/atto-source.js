import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const turn=()=>new Promise(r=>setImmediate(r));
for(const path of process.argv.slice(2)){
 const {StdinStreamContinuation:G}=await import(pathToFileURL(resolve(path)));
 const started=defer(),finish=defer();let calls=0;
 const g=new G({[Symbol.asyncIterator](){return this;},async next(){calls++;if(calls===1){started.resolve();await finish.promise;return {done:false,value:Buffer.from("a\nb\nc\n")};}return {done:true};}},8,16);
 const s=g.open().token,a=g.next(s);await started.promise;assert.equal(g.next(s).code,"READ_BUSY");assert.equal(g.open().code,"READ_BUSY");
 finish.resolve();await turn();assert.equal(g.wakeToken,null);assert(g.retire(a.token));assert(await a.wake);assert.equal(g.wakeToken,a.token);
 assert.deepEqual(await g.dispatch(a.token).result,{ok:true,value:"a"});
 const b=g.next(s);assert.notEqual(a.token,b.token);assert(!g.retire(a.token));assert.equal(g.dispatch(a.token).state,"stale");
 assert(g.retire(b.token));assert(await b.wake);assert.equal(g.dispatch(a.token).state,"stale");assert.deepEqual(await g.dispatch(b.token).result,{ok:true,value:"b"});
 const c=g.next(s);await turn();assert(g.close(s));assert.equal(g.open().code,"READ_BUSY");assert.equal(g.dispatch(c.token).state,"stale");assert(g.retire(c.token));
 const successor=g.open().token;assert.notEqual(s,successor);assert.equal(g.next(s).code,"STALE_LEASE");
 const d=g.next(successor);assert(g.retire(d.token));assert(await d.wake);assert.deepEqual(await g.dispatch(d.token).result,{ok:true,value:"c"});assert.equal(calls,1);
 const e=g.next(successor);assert(g.retire(e.token));assert(await e.wake);
 const terminal=g.dispatch(e.token);assert.equal(g.next(successor).code,"READ_BUSY");
 assert.deepEqual(await terminal.result,{ok:true,value:null});assert.equal(g.next(successor).code,"STALE_LEASE");assert.deepEqual(await g.revoke(),{ok:true});
 // Close and reopen during physical transport; exact old operation is stale.
 for(const first of [false,true]){
  const started=defer(),finish=defer();let closed=0,settled=false;
  const x=new G({[Symbol.asyncIterator](){return this;},async next(){started.resolve();await finish.promise;return {done:false,value:Buffer.from("x\n")};},async return(){closed++;return {done:true};}},8,8);
  const l=x.open().token,op=x.next(l);await started.promise;assert(x.close(l));assert(x.retire(op.token));
  const n=x.open().token,q=x.next(n);assert.equal(x.dispatch(op.token).state,"stale");
  const p=x.revoke();p.then(()=>settled=true);assert.equal(await q.wake,false);
  if(first){assert(x.retire(q.token));await turn();assert(!settled&&closed===0);}
  finish.resolve();await turn();if(!first){assert(!settled&&closed===1);assert(x.retire(q.token));}
  assert.deepEqual(await p,{ok:true});assert.equal(closed,1);assert.equal(x.open().code,"REVOKED");
 }
 // A close between release and terminal classification cannot clear successor.
 const y=new G({async *[Symbol.asyncIterator](){yield Buffer.from("z\n");}},8,8);
 const l=y.open().token,p=y.next(l);assert(y.retire(p.token));assert(await p.wake);
 const r=y.dispatch(p.token);assert(y.close(l));const n=y.open().token,q=y.next(n);assert(y.retire(q.token));
 assert.deepEqual(await r.result,{ok:true,value:"z"});assert(await q.wake);assert.deepEqual(await y.dispatch(q.token).result,{ok:true,value:null});await y.revoke();
 console.log("PASS stream gate: per-demand tokens, successor replay, dual retirement, dispatch-close microtask",path);
}
