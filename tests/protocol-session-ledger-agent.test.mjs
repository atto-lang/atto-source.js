import { Worker } from 'node:worker_threads';
import { ProtocolSessionLedgerV1 as Ledger } from '../src/protocol-session-ledger-v1.mjs';
function check(ok) { if (!ok) throw Error('agent authority invariant'); }
const make = (limit=3n,capacity=1) => new Ledger('Start','End',capacity,limit,[
  {from:'Start',request:'read',to:'Start',reply:'Ack'},
  {from:'Start',request:'close',to:'End',reply:'Closed'}
]);
const schedules = [queueMicrotask, f=>Promise.resolve().then(f), setImmediate];
async function pair(schedule,reverse,left,right) {
  const work = [left,right], result = [];
  const pending = (reverse?[1,0]:[0,1]).map(i=>new Promise((resolve,reject)=>{
    schedule(()=>{try { result[i]=work[i](); resolve(); } catch(e) { reject(e); }});
  }));
  await Promise.all(pending); return result;
}
let cases=0;
for(const schedule of schedules)for(const reverse of [false,true]) {
  const l=make(2n),h=l.open();check(h);
  const [p,aborted]=await pair(schedule,reverse,()=>l.prepare(h,'read'),()=>l.abort(h));
  check(Boolean(p)===!reverse&&aborted===reverse);
  if(p)check(l.cancel_outcome(p)==='NOT_ADMITTED');
  check(l.abort(l.open())&&!l.open());cases++;
  const a=make(),pending=a.prepare(a.open(),'read');
  const [admitted,cancelled]=await pair(schedule,reverse,()=>a.admit(pending),()=>a.cancel_outcome(pending));
  check(admitted===!reverse&&cancelled===(reverse?'NOT_ADMITTED':'OUTCOME_UNKNOWN'));
  check(!a.commit(pending)&&!a.cancel(pending)&&a.abort(a.open()));cases++;
  const b=make(),ticket=b.prepare(b.open(),'close');check(b.admit(ticket)&&b.commit(ticket));
  const [reply,outcome]=await pair(schedule,reverse,()=>b.reply(ticket,'Closed'),()=>b.cancel_outcome(ticket));
  check(Boolean(reply)===!reverse&&outcome===(reverse?'COMMITTED':'REJECTED'));
  if(reply)check(b.complete(reply)&&!b.complete(reply));
  check(!b.reply(ticket,'Closed')&&b.abort(b.open()));cases++;
  const c=make(2n),stale=c.prepare(c.open(),'read');
  const [first,second]=await pair(schedule,reverse,()=>c.restart(),()=>c.restart());
  check(first===!reverse&&second===reverse&&!c.open()&&!c.restart()&&!c.admit(stale));cases++;
}
check(cases===24);
const worker=new Worker("const {parentPort}=require('node:worker_threads');parentPort.on('message',x=>parentPort.postMessage(x));",{eval:true});
const roundtrip=value=>new Promise((resolve,reject)=>{
  const error=e=>{worker.off('message',message);reject(e);};
  const message=x=>{worker.off('error',error);resolve(x);};
  worker.once('error',error);worker.once('message',message);worker.postMessage(value);
});
try {
  const l=make(),h=l.open(),copy=await roundtrip(h);
  check(copy!==h&&copy.session===h.session&&copy.generation===h.generation&&copy.state===h.state);
  check(!l.prepare(copy,'read')&&!l.abort(copy)&&!l.complete(copy)&&!l.open());
  const p=l.prepare(h,'close'),q=await roundtrip(p);
  check(q!==p&&q.session===p.session&&q.generation===p.generation&&q.ordinal===p.ordinal);
  check(!l.admit(q)&&!l.commit(q)&&!l.cancel(q)&&!l.reply(q,'Closed'));
  check(l.admit(p)&&l.commit(p));
  check(!l.reply(q,'Closed')&&!l.cancel(q));
  const terminal=l.reply(p,'Closed'),foreign=await roundtrip(terminal);
  check(!l.complete(foreign)&&l.complete(terminal)&&!l.complete(terminal));
  check(l.restart()&&!l.admit(p)&&!l.admit(q));
} finally { await worker.terminate(); }
console.log('PASS JS agent ordering=24 worker copy boundaries=3 HOST_ONLY');
