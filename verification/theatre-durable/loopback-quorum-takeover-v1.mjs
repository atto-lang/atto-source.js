// HOST ONLY: real independent voter processes, TCP fault proxies, SQLite WAL,
// Ed25519 votes and coordinator SIGKILL. Fixed one-slot, non-equivocating
// certificate witness; no Raft election, Byzantine protocol, or liveness claim.
// Public deterministic fixture keys and trusted fixture requests, never production.
import assert from 'node:assert/strict';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer,createConnection} from 'node:net';
import {createInterface} from 'node:readline';
import {mkdtempSync,rmSync,existsSync,openSync,closeSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {plan,decision} from './transaction-binding-v1.mjs';

const fill=(n,v)=>Buffer.alloc(n,v), eq=(a,b)=>Buffer.from(a).equals(b);
const u64=x=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(x));return b};
const privateKey=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),fill(32,i)]),format:'der',type:'pkcs8'});
const publicKey=i=>createPublicKey(privateKey(i));
const rawKey=i=>publicKey(i).export({format:'der',type:'spki'}).subarray(-32);
const domain=fill(16,1),parts=[1,2,3].map(i=>({id:fill(16,i),epoch:i===1?1n:i===2?9007199254740993n:18446744073709551615n,intent:fill(32,i+10)}));
const digest=plan(domain,fill(16,2),fill(16,3),parts);
const values=[null,decision(digest,true),decision(digest,false)];
const prepMessage=p=>Buffer.concat([Buffer.from('atto-tx-prepare-receipt-v1\0'),digest,p.id,u64(p.epoch),p.intent]);
const proofs=Buffer.concat(parts.map((p,i)=>sign(null,prepMessage(p),privateKey(i+1))));
const roster=n=>{
  const h=createHash('sha256').update('atto-reference-roster-v1').update(domain).update(Buffer.of(n));
  for(let i=1;i<=n;i++)h.update(fill(16,i)).update(rawKey(i+10));
  return h.digest();
};
const voteMessage=(n,i,ballot,value)=>Buffer.concat([Buffer.from('atto-reference-vote-v1'),Buffer.of(2),domain,roster(n),fill(16,i),u64(ballot),value]);
const request=(kind,ballot)=>Buffer.concat([Buffer.of(kind),u64(ballot),values[kind],kind===1?proofs:Buffer.alloc(0)]);
function validRequest(frame){
  if(frame.length<41)return false;
  const kind=frame[0];
  if(![1,2].includes(kind)||frame.length!==(kind===1?233:41)||frame.readBigUInt64BE(1)===0n||!eq(frame.subarray(9,41),values[kind]))return false;
  if(kind===1)for(let i=0;i<parts.length;i++)if(!verify(null,prepMessage(parts[i]),publicKey(i+1),frame.subarray(41+64*i,105+64*i)))return false;
  return true;
}
function certificate(n,kind,ballot,receipts){
  if(receipts.length<=Math.floor(n/2)||receipts.length>n)return false;
  const seen=new Set();
  return receipts.every(({i,sig})=>{
    if(!Number.isInteger(i)||i<1||i>n||seen.has(i)||sig.length!==64)return false;
    seen.add(i);
    return verify(null,voteMessage(n,i,ballot,values[kind]),publicKey(i+10),sig);
  });
}
function voter(path,n,i,provision){
  if(provision){const fd=openSync(path,'wx',0o600);closeSync(fd)}
  else if(!existsSync(path))throw Error('missing durable voter');
  const db=new DatabaseSync(path), rd=roster(n),pk=rawKey(i+10);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000');
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous,2);
  if(provision){
    db.exec('BEGIN IMMEDIATE; CREATE TABLE owner(slot INTEGER PRIMARY KEY CHECK(slot=1), roster BLOB NOT NULL CHECK(length(roster)=32), id INTEGER NOT NULL, pk BLOB NOT NULL CHECK(length(pk)=32)) STRICT; CREATE TABLE vote(slot INTEGER PRIMARY KEY CHECK(slot=1), value BLOB NOT NULL CHECK(length(value)=32), ballot BLOB NOT NULL CHECK(length(ballot)=8)) STRICT;');
    db.prepare('INSERT INTO owner VALUES(1,?,?,?)').run(rd,i,pk);db.exec('COMMIT');
  }
  const checkOwner=()=>{const row=db.prepare("SELECT CASE WHEN typeof(roster)='blob' AND length(roster)=32 THEN roster END AS roster,id,CASE WHEN typeof(pk)='blob' AND length(pk)=32 THEN pk END AS pk FROM owner WHERE slot=1").get();assert(row&&row.roster&&row.pk&&eq(row.roster,rd)&&row.id===i&&eq(row.pk,pk))};
  const readVote=()=>{const row=db.prepare("SELECT CASE WHEN typeof(value)='blob' AND length(value)=32 THEN value END AS value,CASE WHEN typeof(ballot)='blob' AND length(ballot)=8 THEN ballot END AS ballot FROM vote WHERE slot=1").get();if(row)assert(row.value&&row.ballot&&Buffer.from(row.ballot).readBigUInt64BE()>0n&&values.slice(1).some(v=>eq(v,row.value)));return row};
  checkOwner();
  const server=createServer({allowHalfOpen:true},socket=>{
    let frame=Buffer.alloc(0);
    socket.setTimeout(3000,()=>socket.destroy());socket.on('error',()=>socket.destroy());
    socket.on('data',b=>{if(frame.length+b.length>233){socket.destroy();return}frame=Buffer.concat([frame,b])});
    socket.on('end',()=>{
      if(!validRequest(frame)){socket.end();return}
      const ballot=frame.readBigUInt64BE(1),value=frame.subarray(9,41);
      try{
        db.exec('BEGIN IMMEDIATE');checkOwner();
        const prior=readVote();
        if(prior){
          if(!eq(prior.value,value)||Buffer.from(prior.ballot).readBigUInt64BE()>ballot){db.exec('ROLLBACK');socket.end();return}
          assert.equal(db.prepare('UPDATE vote SET ballot=? WHERE slot=1').run(u64(ballot)).changes,1);
        }else assert.equal(db.prepare('INSERT INTO vote VALUES(1,?,?)').run(value,u64(ballot)).changes,1);
        checkOwner();const stored=readVote();assert(stored&&eq(stored.value,value)&&eq(stored.ballot,u64(ballot)));
        db.exec('COMMIT');
      }catch(e){if(db.isTransaction)db.exec('ROLLBACK');socket.destroy();return}
      socket.end(sign(null,voteMessage(n,i,ballot,value),privateKey(i+10)));
    });
  });
  server.listen(0,'127.0.0.1',()=>console.log('READY '+server.address().port));
}
const children=[],proxies=[];
function start(args){
  const child=spawn(process.execPath,[...process.execArgv,fileURLToPath(import.meta.url),...args],{stdio:['ignore','pipe','inherit']});
  children.push(child);return child;
}
async function launch(path,n,i,provision){
  const child=start(['voter',path,String(n),String(i),String(+provision)]),exit=once(child,'exit'),reader=createInterface({input:child.stdout});
  const port=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('voter readiness timeout')),6000);
    const finish=(e,v)=>{clearTimeout(timer);e?reject(e):resolve(v)};
    reader.on('line',l=>{if(/^READY [0-9]+$/.test(l))finish(null,Number(l.slice(6)))});
    child.once('error',e=>finish(e));child.once('exit',()=>finish(Error('voter exited before readiness')));
  });
  reader.close();child.stdout.resume();return {child,exit,port};
}
async function proxy(target){
  const state={target,allowed:true,port:0,server:null};
  const server=createServer({allowHalfOpen:true},down=>{
    if(!state.allowed){down.destroy();return}
    const up=createConnection({host:'127.0.0.1',port:state.target.port,allowHalfOpen:true});
    const close=()=>{down.destroy();up.destroy()};
    down.setTimeout(3000,close);up.setTimeout(3000,close);
    down.on('error',close);up.on('error',close);
    down.pipe(up);up.pipe(down);
  });
  state.server=server;proxies.push(state);
  server.listen(0,'127.0.0.1');await once(server,'listening');state.port=server.address().port;
  return state;
}
async function exchange(port,frame){
  return new Promise((resolve,reject)=>{
    const s=createConnection({host:'127.0.0.1',port});let data=Buffer.alloc(0),failed=false;
    s.setTimeout(4000,()=>{failed=true;s.destroy();reject(Error('exchange timeout'))});
    s.on('connect',()=>s.end(frame));
    s.on('data',b=>{if(data.length+b.length>64){failed=true;s.destroy();reject(Error('oversize vote'));return}data=Buffer.concat([data,b])});
    s.on('error',e=>{if(e.code!=='ECONNRESET'&&e.code!=='EPIPE'){failed=true;reject(e)}});
    s.on('close',()=>{if(!failed)resolve(data)});
  });
}
async function coordinator(n,kind,ballot,ports,crash){
  const replies=await Promise.all(ports.map(p=>exchange(p,request(kind,ballot))));
  const signed=replies.map((sig,j)=>({i:j+1,sig})).filter(r=>r.sig.length===64);
  const ok=certificate(n,kind,ballot,signed);
  if(crash){assert(ok,'leader must hold quorum before injected death');process.kill(process.pid,'SIGKILL')}
  console.log('COORD '+JSON.stringify({count:signed.length,cert:ok}));
}
async function invoke(n,kind,ballot,links,crash=false){
  const child=start(['coordinator',String(n),String(kind),String(ballot),JSON.stringify(links.map(x=>x.port)),String(+crash)]);
  let output='';child.stdout.on('data',b=>output+=b);
  const [code,signal]=await once(child,'close');
  if(crash){assert.equal(code,null);assert.equal(signal,'SIGKILL');return}
  assert.equal(code,0,output);assert.equal(signal,null);
  const result=output.split('\n').find(l=>l.startsWith('COORD '));assert(result,output);
  return JSON.parse(result.slice(6));
}
async function scenario(root,n){
  const q=Math.floor(n/2)+1,paths=Array.from({length:n},(_,j)=>join(root,'n'+n+'-v'+j+'.sqlite'));
  const workers=await Promise.all(paths.map((p,j)=>launch(p,n,j+1,true)));
  const a=await Promise.all(workers.map(proxy)),b=await Promise.all(workers.map(proxy));
  const bad=request(1,1);bad[42]^=1;
  assert.equal((await exchange(a[0].port,bad)).length,0);
  assert.equal((await exchange(a[0].port,request(1,1).subarray(0,169))).length,0);
  {const db=new DatabaseSync(paths[0],{readOnly:true});assert.equal(db.prepare('SELECT count(*) c FROM vote').get().c,0);db.close()}
  const fault=new DatabaseSync(paths[0]);
  async function rejectWrite(ddl,ballot){
    const before=fault.prepare('SELECT * FROM vote').get();
    fault.exec(ddl);
    try{assert.equal((await exchange(a[0].port,request(1,ballot))).length,0);assert.deepEqual(fault.prepare('SELECT * FROM vote').get(),before)}
    finally{fault.exec('DROP TRIGGER fault')}
  }
  await rejectWrite("CREATE TRIGGER fault BEFORE INSERT ON vote BEGIN SELECT RAISE(IGNORE); END;",1);
  await rejectWrite("CREATE TRIGGER fault AFTER INSERT ON vote BEGIN UPDATE vote SET value=zeroblob(32); END;",1);
  // 1+1+1 (three) or 2+2+1 (five): independent TCP endpoints are cut.
  for(let j=0;j<n;j++){a[j].allowed=j<q-1;b[j].allowed=j>=q}
  assert.deepEqual(await invoke(n,1,1,a),{count:q-1,cert:false});
  assert.deepEqual(await invoke(n,2,1,b),{count:q-1,cert:false});
  await rejectWrite("CREATE TRIGGER fault BEFORE UPDATE ON vote BEGIN SELECT RAISE(IGNORE); END;",2);
  await rejectWrite("CREATE TRIGGER fault AFTER UPDATE ON vote BEGIN UPDATE vote SET ballot=zeroblob(8); END;",2);
  fault.close();
  // A gets one additional voter; leader is killed after majority replies.
  a[q-1].allowed=true;await invoke(n,1,1,a,true);
  let commits=0,aborts=0;
  for(const p of paths){const db=new DatabaseSync(p,{readOnly:true});const row=db.prepare('SELECT value FROM vote').get();assert(row);if(eq(row.value,values[1]))commits++;else if(eq(row.value,values[2]))aborts++;else assert.fail('unknown value');db.close()}
  assert.equal(commits,q);assert.equal(aborts,n-q);
  // Restart a majority voter from its durable SQLite state and retarget proxies.
  workers[0].child.kill('SIGKILL');assert.equal((await workers[0].exit)[1],'SIGKILL');
  workers[0]=await launch(paths[0],n,1,false);a[0].target=workers[0];b[0].target=workers[0];
  // Heal B's side. Opposite quorum cannot form, even at higher ballot.
  for(const link of b)link.allowed=true;
  assert.deepEqual(await invoke(n,2,2,b),{count:n-q,cert:false});
  assert.deepEqual(await invoke(n,1,3,b),{count:q,cert:true});
  // Old ballot cannot acquire new commit signatures after recovery.
  for(const link of a)link.allowed=true;
  assert.deepEqual(await invoke(n,1,1,a),{count:0,cert:false});
  for(let j=0;j<q;j++){
    const db=new DatabaseSync(paths[j],{readOnly:true}),row=db.prepare('SELECT value,ballot FROM vote').get();
    assert(eq(row.value,values[1]));assert.equal(Buffer.from(row.ballot).readBigUInt64BE(),3n);db.close();
  }
  const sig=sign(null,voteMessage(n,1,3,values[1]),privateKey(11));
  assert(!certificate(n,1,3,Array.from({length:q},()=>({i:1,sig}))));
  console.log('THEATRE_TCP_VOTER_READBACK_PASS voters='+n+' suppressed=2 rewritten=2 guest_atto=0');
  console.log('THEATRE_TCP_QUORUM_PASS voters='+n+' minority='+String(q-1)+' majority='+q+' leader_sigkill=1 voter_restart=1 conflicting_quorum=0 guest_atto=0');
}
async function test(){
  const root=mkdtempSync(join(tmpdir(),'theatre-quorum-'));
  try{for(const n of [3,5])await scenario(root,n)}
  finally{
    await Promise.all(children.map(async c=>{if(c.exitCode===null&&c.signalCode===null){const e=once(c,'exit');c.kill('SIGKILL');await e}}));
    await Promise.all(proxies.map(p=>new Promise(resolve=>p.server.close(resolve))));
    rmSync(root,{recursive:true,force:true});
  }
}
const a=process.argv;
if(a[2]==='voter')voter(a[3],Number(a[4]),Number(a[5]),a[6]==='1');
else if(a[2]==='coordinator')await coordinator(Number(a[3]),Number(a[4]),BigInt(a[5]),JSON.parse(a[6]),a[7]==='1');
else await test();
