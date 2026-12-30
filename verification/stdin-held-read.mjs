import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const turn=()=>new Promise(r=>setImmediate(r));
const enc=new TextEncoder();
for(const path of process.argv.slice(2)){
  const {StdinReadContinuation:G}=await import(pathToFileURL(path));
  for(const first of [false,true])for(const outcome of ["record","eof","failure","invalid"]){
    const started=defer(),finish=defer();
    const source={ [Symbol.asyncIterator](){return this;},async next(){started.resolve();await finish.promise;
      if(outcome==="failure")throw Error("transport");
      return outcome==="eof"?{done:true}:{done:false,value:outcome==="invalid"?Uint8Array.of(255,10):enc.encode("x\n")};
    },async return(){return {done:true};}};
    const g=new G(source,8,8),a=g.begin();assert(a.ok);await started.promise;
    assert.equal(g.wakeToken,null);assert.equal(g.begin().code,"READ_BUSY");
    if(first){assert(g.retire(a.token));assert.equal(g.wakeToken,null);}
    finish.resolve();await turn();
    if(!first){assert.equal(g.wakeToken,null);assert.equal(g.dispatch(a.token).state,"waiting");assert(g.retire(a.token));}
    assert.equal(await a.wake,true);assert.equal(g.wakeToken,a.token);assert.equal(g.wakeToken,a.token);
    assert.equal(g.dispatch({}).state,"stale");const r=g.dispatch(a.token);assert.equal(r.state,"ready");
    const expected=outcome==="record"?{ok:true,value:"x"}:outcome==="eof"?{ok:true,value:null}:{ok:false,code:"SOURCE_FAILURE"};
    assert.deepEqual(await r.result,expected);assert.equal(g.wakeToken,null);assert.equal(g.dispatch(a.token).state,"stale");
    assert.deepEqual(await g.revoke(),{ok:true});
  }
  for(const after of [false,true]){
    const started=defer(),finish=defer();let calls=0;
    const g=new G({[Symbol.asyncIterator](){return this;},async next(){calls++;started.resolve();await finish.promise;return {done:false,value:enc.encode("x\n")};}});
    const a=g.begin();await started.promise;
    if(after){finish.resolve();await turn();}
    assert(g.abandon(a.token));assert.equal(g.begin().code,"READ_BUSY");assert(g.retire(a.token));
    const b=g.begin();assert(g.retire(b.token));if(!after)finish.resolve();
    assert.equal(await b.wake,true);assert.deepEqual(await g.dispatch(b.token).result,{ok:true,value:"x"});assert.equal(calls,1);
    assert.equal(g.dispatch(a.token).state,"stale");await g.revoke();
  }
  for(const first of [false,true]){
    const started=defer(),finish=defer();let closed=0,done=false;
    const g=new G({[Symbol.asyncIterator](){return this;},async next(){started.resolve();await finish.promise;return {done:false,value:enc.encode("x\n")};},async return(){closed++;return {done:true};}});
    const a=g.begin();await started.promise;const p=g.revoke();assert.equal(g.revoke(),p);p.then(()=>done=true);
    assert.equal(await a.wake,false);assert.equal(g.dispatch(a.token).state,"stale");
    if(first){assert(g.retire(a.token));await turn();assert(!done&&closed===0);}
    finish.resolve();await turn();
    if(!first){assert(!done&&closed===1);assert(g.retire(a.token));}
    assert.deepEqual(await p,{ok:true});assert.equal(closed,1);assert.equal(g.begin().code,"REVOKED");
  }

  // A resolved wake promise remains true after revoke; dispatch must recheck authority.
  for(const outcome of ["record","eof","failure"]){
    const g=new G({[Symbol.asyncIterator](){return this;},async next(){
      if(outcome==="failure")throw Error("transport");
      return outcome==="eof"?{done:true}:{done:false,value:enc.encode("x\n")};
    },async return(){return {done:true};}});
    const a=g.begin();assert(g.retire(a.token));assert.equal(await a.wake,true);
    const queued=g.wakeToken;assert.equal(queued,a.token);
    assert.deepEqual(await g.revoke(),{ok:true});
    assert.equal(await a.wake,true);assert.equal(g.wakeToken,null);
    assert.equal(g.dispatch(queued).state,"stale");assert.equal(g.retire(queued),false);
    assert.equal(g.begin().code,"REVOKED");
  }
  {
    let calls=0;
    const g=new G({[Symbol.asyncIterator](){return this;},async next(){calls++;return {done:false,value:enc.encode("a\nb\n")};},async return(){return {done:true};}});
    const a=g.begin();assert(g.retire(a.token));assert.equal(await a.wake,true);
    const queued=g.wakeToken;assert.equal(queued,a.token);
    assert.deepEqual(await g.dispatch(queued).result,{ok:true,value:"a"});
    const b=g.begin();assert(g.retire(b.token));assert.equal(await b.wake,true);
    assert.equal(g.dispatch(queued).state,"stale");assert.equal(g.retire(queued),false);
    assert.equal(g.wakeToken,b.token);assert.deepEqual(await g.dispatch(b.token).result,{ok:true,value:"b"});
    assert.equal(calls,1);await g.revoke();
  }
  {
    const g=new G({[Symbol.asyncIterator](){return this;},async next(){return {done:false,value:enc.encode("x\n")};},async return(){return {done:true};}});
    const a=g.begin();assert(g.retire(a.token));assert.equal(await a.wake,true);
    const queued=g.wakeToken;assert(g.abandon(queued));
    const b=g.begin();assert(g.retire(b.token));assert.equal(await b.wake,true);
    assert.equal(await a.wake,true);assert.equal(g.dispatch(queued).state,"stale");
    assert.equal(g.wakeToken,b.token);assert.deepEqual(await g.dispatch(b.token).result,{ok:true,value:"x"});await g.revoke();
  }
  console.log("PASS queued wake revocation, abandonment and successor authority",path);

  console.log("PASS held read gate: both orders, terminal outcomes, abandonment, stale wake, dual retirement",path);
}
