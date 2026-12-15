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

 // Cancel one demand without losing its stream lease. Three orderings:
 // in-flight transport, staged-but-not-retired, and already-observed wake.
 for(const order of [0,1,2])for(const outcome of ["record","eof","failure","invalid"]){
  const started=defer(),finish=defer();let calls=0;
  const g=new G({[Symbol.asyncIterator](){return this;},async next(){
   calls++;started.resolve();await finish.promise;
   if(outcome==="failure")throw Error("transport");
   return outcome==="eof"?{done:true}:{done:false,value:outcome==="invalid"?Buffer.from([255,10]):Buffer.from("x\ny\n")};
  },async return(){return {done:true};}},8,16);
  const l=g.open().token,op=g.next(l);await started.promise;
  const other=new G({async *[Symbol.asyncIterator](){yield Buffer.from("foreign\n");}},8,16);
  const foreign=other.next(other.open().token);assert(!g.abandon(foreign.token)&&!g.abandon(null));
  if(order!==0){finish.resolve();await turn();}
  if(order===2){assert(g.retire(op.token));assert(await op.wake);assert.equal(g.wakeToken,op.token);}
  assert(g.abandon(op.token));assert(!g.abandon(op.token));assert.equal(g.wakeToken,null);
  assert.equal(g.dispatch(op.token).state,"stale");
  assert.equal(await op.wake,order===2);
  if(order!==2){assert.equal(g.next(l).code,"READ_BUSY");assert(g.retire(op.token));}
  assert.equal(g.open().code,"CONSUMER_BUSY");
  const n=g.next(l);assert(n.ok&&n.token!==op.token);assert(g.retire(n.token));
  if(order===0){await turn();assert.equal(calls,1);finish.resolve();}
  assert(await n.wake);assert.equal(g.wakeToken,n.token);assert(!g.abandon(op.token));
  const r=g.dispatch(n.token);assert.equal(r.state,"ready");assert(!g.abandon(n.token));
  assert.deepEqual(await r.result,outcome==="record"?{ok:true,value:"x"}:outcome==="eof"?{ok:true,value:null}:{ok:false,code:"SOURCE_FAILURE"});
  if(outcome==="record"){
   const tail=g.next(l);assert(g.retire(tail.token));assert(await tail.wake);
   assert.deepEqual(await g.dispatch(tail.token).result,{ok:true,value:"y"});assert(g.close(l));
  }else assert.equal(g.next(l).code,"STALE_LEASE");
  assert.equal(calls,1);assert.deepEqual(await g.revoke(),{ok:true});
  const done=other.revoke();assert(other.retire(foreign.token));assert.deepEqual(await done,{ok:true});
 }
 for(const revoke of [false,true]){
  const started=defer(),finish=defer();let calls=0,settled=false;
  const g=new G({[Symbol.asyncIterator](){return this;},async next(){calls++;started.resolve();await finish.promise;return {done:false,value:Buffer.from("x\n")};},async return(){return {done:true};}},8,8);
  const l=g.open().token,op=g.next(l);await started.promise;assert(g.abandon(op.token));
  let done;if(revoke){done=g.revoke();done.then(()=>settled=true);}else{assert(g.close(l));assert.equal(g.open().code,"READ_BUSY");}
  await turn();assert(!settled);assert.equal(g.dispatch(op.token).state,"stale");
  assert(g.retire(op.token));if(revoke){await turn();assert(!settled);}
  finish.resolve();
  if(!revoke){const n=g.next(g.open().token);assert(g.retire(n.token));assert(await n.wake);assert.deepEqual(await g.dispatch(n.token).result,{ok:true,value:"x"});done=g.revoke();}
  assert.deepEqual(await done,{ok:true});assert.equal(calls,1);
 }
 console.log("PASS per-demand stream cancellation: 12 outcome/order cases and close/revoke fences",path);

 // Explicit select admission has the same held semantics as ordinary JS
 // next, including already staged records and terminal outcomes.
 for(const outcome of ["record","eof","failure","invalid"]){
  let calls=0;
  const g=new G({[Symbol.asyncIterator](){return this;},async next(){
   calls++;
   if(outcome==="failure")throw Error("transport");
   return outcome==="eof"?{done:true}:{done:false,value:outcome==="invalid"?Buffer.from([255,10]):Buffer.from("x\ny\n")};
  },async return(){return {done:true};}},8,16);
  const l=g.open().token,a=g.reserveNext(l);assert(a.ok&&g.retire(a.token));
  assert(await a.wake);assert(g.abandon(a.token));
  const b=g.reserveNext(l);assert(b.ok&&b.token!==a.token);
  assert.equal(g.wakeToken,null);assert.equal(g.dispatch(b.token).state,"waiting");
  assert.equal(g.next(l).code,"READ_BUSY");assert.equal(g.reserveNext(l).code,"READ_BUSY");
  assert(g.retire(b.token));assert(await b.wake);assert(g.abandon(b.token));
  assert.equal(g.dispatch(b.token).state,"stale");
  const c=g.reserveNext(l);assert(c.ok&&c.token!==b.token);
  assert(!g.abandon(a.token)&&!g.retire(b.token)&&g.retire(c.token));
  assert(await c.wake);assert.equal(g.dispatch(b.token).state,"stale");
  assert.deepEqual(await g.dispatch(c.token).result,outcome==="record"?{ok:true,value:"x"}:outcome==="eof"?{ok:true,value:null}:{ok:false,code:"SOURCE_FAILURE"});
  assert.equal(g.dispatch(c.token).state,"stale");
  if(outcome==="record"){
   const d=g.next(l);assert(g.retire(d.token)&&await d.wake);
   assert.deepEqual(await g.dispatch(d.token).result,{ok:true,value:"y"});assert(g.close(l));
  }else assert.equal(g.reserveNext(l).code,"STALE_LEASE");
  assert.equal(calls,1);assert.deepEqual(await g.revoke(),{ok:true});
 }
 console.log("PASS held stream selection: staged record and terminal outcomes remain unconsumed until commit",path);

 // Real independent descriptors: the losing reservation may retire either
 // before or after its pending provider callback. No synthetic scheduler.
 for(const retireFirst of [false,true])for(const outcome of ["record","eof","failure","invalid"]){
  const started=defer(),finish=defer();let calls=0;
  const winner=new G({async *[Symbol.asyncIterator](){yield Buffer.from("winner\n");}},8,16);
  const loser=new G({[Symbol.asyncIterator](){return this;},async next(){
   calls++;started.resolve();await finish.promise;
   if(outcome==="failure")throw Error("transport");
   return outcome==="eof"?{done:true}:{done:false,value:outcome==="invalid"?Buffer.from([255,10]):Buffer.from("x\n")};
  },async return(){return {done:true};}},8,16);
  const wl=winner.open().token,ll=loser.open().token;
  const w=winner.reserveNext(wl),old=loser.reserveNext(ll);assert(w.ok&&old.ok);
  await started.promise;
  assert(!winner.retire(old.token)&&!loser.abandon(w.token));
  assert.equal(winner.dispatch(old.token).state,"stale");
  assert(winner.retire(w.token)&&await w.wake);
  assert.deepEqual(await winner.dispatch(w.token).result,{ok:true,value:"winner"});
  assert(loser.abandon(old.token));assert.equal(await old.wake,false);
  assert.equal(loser.dispatch(old.token).state,"stale");
  assert.equal(loser.reserveNext(ll).code,"READ_BUSY");
  if(retireFirst)assert(loser.retire(old.token));
  else{finish.resolve();await turn();assert.equal(loser.reserveNext(ll).code,"READ_BUSY");assert(loser.retire(old.token));}
  const next=loser.reserveNext(ll);assert(next.ok&&next.token!==old.token);
  if(retireFirst){await turn();assert.equal(calls,1);finish.resolve();}
  assert.equal(loser.wakeToken,null);assert.equal(loser.dispatch(next.token).state,"waiting");
  assert(!loser.retire(old.token)&&!loser.abandon(old.token));
  assert(loser.retire(next.token)&&await next.wake);
  assert.deepEqual(await loser.dispatch(next.token).result,outcome==="record"?{ok:true,value:"x"}:outcome==="eof"?{ok:true,value:null}:{ok:false,code:"SOURCE_FAILURE"});
  assert.equal(loser.dispatch(next.token).state,"stale");assert.equal(calls,1);
  assert.deepEqual(await winner.revoke(),{ok:true});assert.deepEqual(await loser.revoke(),{ok:true});
 }
 for(const carrierFirst of [false,true]){
  const started=defer(),finish=defer();let closed=0,settled=false;
  const g=new G({[Symbol.asyncIterator](){return this;},async next(){started.resolve();await finish.promise;return {done:false,value:Buffer.from("late\n")};},async return(){closed++;return {done:true};}},8,8);
  const l=g.open().token,op=g.reserveNext(l);await started.promise;
  const done=g.revoke();done.then(()=>settled=true);assert.equal(await op.wake,false);
  assert.equal(g.dispatch(op.token).state,"stale");
  if(carrierFirst){assert(g.retire(op.token));await turn();assert(!settled&&closed===0);}
  finish.resolve();await turn();
  if(!carrierFirst){assert(!settled&&closed===1);assert(g.retire(op.token));}
  assert.deepEqual(await done,{ok:true});assert.equal(closed,1);assert.equal(g.open().code,"REVOKED");
 }
 console.log("PASS held select: eight loser outcome/order cases and two revoke retirement orders",path);

 // Commit is a single owner turn: both exact held tokens are checked, and
 // no selected result is exposed before the loser has been abandoned.
 for(const reverse of [false,true])for(const loserRetired of [false,true])for(const outcome of ["record","eof","failure","invalid"]){
  const started=[defer(),defer()],finish=[defer(),defer()];
  const gates=[0,1].map(i=>new G({[Symbol.asyncIterator](){return this;},async next(){
   started[i].resolve();await finish[i].promise;
   if(i===Number(reverse))return {done:false,value:Buffer.from("win\n")};
   if(outcome==="failure")throw Error("transport");
   return outcome==="eof"?{done:true}:{done:false,value:outcome==="invalid"?Buffer.from([255,10]):Buffer.from("lose\n")};
  },async return(){return {done:true};}},8,16));
  const leases=gates.map(x=>x.open().token),ops=gates.map((x,i)=>x.reserveNext(leases[i]));
  await Promise.all(started.map(x=>x.promise));
  const wi=Number(reverse),li=1-wi,w=gates[wi],l=gates[li],wt=ops[wi].token,lt=ops[li].token;
  assert.equal(G.commitPair(w,wt,l,lt).state,"waiting");
  finish.forEach(x=>x.resolve());await turn();
  assert.equal(G.commitPair(w,wt,l,lt).state,"waiting");
  assert(w.retire(wt));assert(await ops[wi].wake);if(loserRetired){assert(l.retire(lt));assert(await ops[li].wake);}
  assert.equal(G.commitPair(w,wt,w,wt).state,"stale");
  assert.equal(G.commitPair(w,wt,l,wt).state,"stale");assert.equal(w.wakeToken,wt);
  const committed=G.commitPair(w,wt,l,lt);assert.equal(committed.state,"ready");
  assert.equal(l.dispatch(lt).state,"stale");assert.equal(G.commitPair(w,wt,l,lt).state,"stale");
  assert.deepEqual(await committed.result,{ok:true,value:"win"});
  if(!loserRetired){assert.equal(l.reserveNext(leases[li]).code,"READ_BUSY");assert(l.retire(lt));}
  const n=l.reserveNext(leases[li]);assert(n.ok&&n.token!==lt&&l.retire(n.token));assert(await n.wake);
  assert.deepEqual(await l.dispatch(n.token).result,outcome==="record"?{ok:true,value:"lose"}:outcome==="eof"?{ok:true,value:null}:{ok:false,code:"SOURCE_FAILURE"});
  await Promise.all(gates.map(g=>g.revoke()));
 }
 {
  const a=new G({async *[Symbol.asyncIterator](){yield Buffer.from("x\n");}},8,8);
  const b=new G({async *[Symbol.asyncIterator](){yield Buffer.from("y\n");}},8,8);
  const al=a.open().token,bl=b.open().token,ao=a.reserveNext(al),bo=b.next(bl);
  assert(a.retire(ao.token)&&await ao.wake);
  assert.equal(G.commitPair(a,ao.token,b,bo.token).state,"stale");
  assert(b.abandon(bo.token)&&b.retire(bo.token));
  const fresh=b.reserveNext(bl);
  assert.equal(G.commitPair(a,ao.token,b,bo.token).state,"stale");
  assert.deepEqual(await G.commitPair(a,ao.token,b,fresh.token).result,{ok:true,value:"x"});
  assert(b.retire(fresh.token));await Promise.all([a.revoke(),b.revoke()]);
 }
 console.log("PASS pair selection commit: 16 histories, exact held tokens, retirement and loser replay",path);

 for(const retireFirst of [false,true]){
  const started=defer(),finish=defer();let calls=0;
  const g=new G({[Symbol.asyncIterator](){return this;},async next(){
   if(++calls===1){started.resolve();await finish.promise;return {done:false,value:Buffer.from("a\nb\nc\n")};}
   return {done:true};
  },async return(){return {done:true};}},8,16);
  const a=g.beginRead();assert(a.ok);await started.promise;
  assert.equal(g.open().code,"READ_BUSY");assert.equal(g.beginRead().code,"READ_BUSY");
  if(retireFirst)assert(g.retire(a.token));
  assert(g.abandon(a.token));assert.equal(g.dispatch(a.token).state,"stale");
  if(!retireFirst){assert.equal(g.open().code,"READ_BUSY");assert(g.retire(a.token));}
  const s=g.open();assert(s.ok);assert.equal(g.beginRead().code,"CONSUMER_BUSY");
  const b=g.reserveNext(s.token);assert(b.ok&&b.token!==a.token&&!g.retire(a.token));
  assert(g.retire(b.token));await turn();assert.equal(calls,1);
  finish.resolve();assert(await b.wake);
  assert.deepEqual(await g.dispatch(b.token).result,{ok:true,value:"a"});
  assert.equal(g.beginRead().code,"CONSUMER_BUSY");assert(g.close(s.token));
  const c=g.beginRead();assert(c.ok&&g.retire(c.token)&&await c.wake);
  assert.deepEqual(await g.dispatch(c.token).result,{ok:true,value:"b"});
  const t=g.open();assert(t.ok);const d=g.next(t.token);assert(g.retire(d.token)&&await d.wake);
  assert.deepEqual(await g.dispatch(d.token).result,{ok:true,value:"c"});assert(g.close(t.token));
  const e=g.reserveRead();assert(e.ok&&g.retire(e.token)&&await e.wake);
  assert.deepEqual(await g.dispatch(e.token).result,{ok:true,value:null});
  const f=g.beginRead();assert(f.ok&&g.retire(f.token)&&await f.wake);
  assert.deepEqual(await g.dispatch(f.token).result,{ok:true,value:null});assert.equal(calls,2);
  await g.revoke();
 }
 {
  const a=new G({async *[Symbol.asyncIterator](){yield Buffer.from("x\n");}},8,8);
  const b=new G({async *[Symbol.asyncIterator](){yield Buffer.from("y\n");}},8,8);
  const x=a.reserveRead(),y=b.reserveRead();assert(a.retire(x.token)&&await x.wake);await turn();
  assert.deepEqual(await G.commitPair(a,x.token,b,y.token).result,{ok:true,value:"x"});
  assert.equal(b.open().code,"READ_BUSY");assert(b.retire(y.token));
  const s=b.open();assert(s.ok);const z=b.reserveNext(s.token);assert(b.retire(z.token)&&await z.wake);
  assert.deepEqual(await b.dispatch(z.token).result,{ok:true,value:"y"});
  assert(b.close(s.token));await Promise.all([a.revoke(),b.revoke()]);
 }
 console.log("PASS shared descriptor gate: one-shot/stream handoff, physical replay and selection",path);

 for(let winner=0;winner<3;winner++){
  const gates=[0,1,2].map(i=>new G({async *[Symbol.asyncIterator](){yield Buffer.from(String.fromCharCode(97+i)+"\n");}},8,8));
  const stream=gates[1].open().token;
  const ops=[gates[0].reserveRead(),gates[1].reserveNext(stream),gates[2].reserveRead()];
  const arms=gates.map((gate,i)=>Object.freeze({gate,token:ops[i].token}));
  await turn();assert.equal(G.commitMany(arms,winner).state,"waiting");
  assert(gates[winner].retire(ops[winner].token)&&await ops[winner].wake);
  const bad=arms.slice();bad[2]={gate:gates[2],token:ops[0].token};
  assert.equal(G.commitMany(bad,winner).state,"stale");
  bad[2]=arms[0];assert.equal(G.commitMany(bad,winner).state,"stale");
  assert.equal(G.commitMany(arms,3).state,"stale");assert.equal(G.commitMany(Array(65).fill(arms[0]),0).state,"stale");
  assert.equal(gates[winner].wakeToken,ops[winner].token);
  const result=G.commitMany(arms,winner);assert.equal(result.state,"ready");
  for(let i=0;i<3;i++)if(i!==winner)assert.equal(gates[i].dispatch(ops[i].token).state,"stale");
  assert.deepEqual(await result.result,{ok:true,value:String.fromCharCode(97+winner)});
  assert.equal(G.commitMany(arms,winner).state,"stale");
  for(let i=0;i<3;i++)if(i!==winner){
   assert(gates[i].retire(ops[i].token));const n=i===1?gates[i].reserveNext(stream):gates[i].beginRead();
   assert(n.ok&&gates[i].retire(n.token)&&await n.wake);
   assert.deepEqual(await gates[i].dispatch(n.token).result,{ok:true,value:String.fromCharCode(97+i)});
  }
  assert(gates[1].close(stream));await Promise.all(gates.map(g=>g.revoke()));
 }
 console.log("PASS multi selection commit: mixed arms, all winners, preflight and loser replay",path);
 console.log("PASS stream gate: per-demand tokens, successor replay, dual retirement, dispatch-close microtask",path);
}
