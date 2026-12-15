// HOST ONLY: SQLite outbox and subscriber effect/dedup reference.
// Trusted fixture supplies the immutable committed decision and enrolled keys.
// No production Ensemble, Raft, Director authority or transport is certified.
import assert from 'node:assert/strict';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const hash=b=>createHash('sha256').update(b).digest(),eq=(a,b)=>a!==null&&a!==undefined&&Buffer.from(a).equals(b);
const plan=hash('fixture committed plan'),payload=Buffer.from('committed transfer'),event=hash(Buffer.concat([Buffer.from('atto-fixture-event-v1\0'),plan]));
const digest=hash(payload),ids=[1,2,3],epoch=Buffer.alloc(8);epoch.writeBigUInt64BE(9007199254740993n);
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),type:'pkcs8',format:'der'});
const pubs=ids.map(i=>createPublicKey(key(i)));
const msg=i=>Buffer.concat([Buffer.from('atto-fixture-settled-v1\0'),plan,event,digest,Buffer.alloc(16,i),epoch]);
function open(path){
  const db=new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000');
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous,2);
  return db;
}
function atomic(db,f){
  db.exec('BEGIN IMMEDIATE');
  try{const result=f();db.exec('COMMIT');return result}
  catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
}
function settle(db,i){
  assert(ids.includes(i));
  atomic(db,()=>{
    const prior=db.prepare('SELECT event,digest FROM settled WHERE slot=1').get();
    if(!prior)assert.equal(db.prepare('INSERT INTO settled VALUES(1,?,?)').run(event,digest).changes,1);
    const stored=db.prepare('SELECT event,digest FROM settled WHERE slot=1').get();
    assert(stored&&eq(stored.event,event)&&eq(stored.digest,digest));
  });
  return {i,sig:sign(null,msg(i),key(i))};
}
function publish(db,receipts){
  assert.equal(receipts.length,ids.length);
  const seen=new Set();
  for(const r of receipts){
    assert(ids.includes(r.i)&&!seen.has(r.i)&&r.sig.length===64&&verify(null,msg(r.i),pubs[r.i-1],r.sig));
    seen.add(r.i);
  }
  return atomic(db,()=>{
    const prior=db.prepare('SELECT digest,payload FROM outbox WHERE id=?').get(event);
    if(!prior)assert.equal(db.prepare('INSERT INTO outbox VALUES(?,?,?)').run(event,digest,payload).changes,1);
    const stored=db.prepare('SELECT digest,payload FROM outbox WHERE id=?').get(event);
    assert(stored&&eq(stored.digest,digest)&&eq(stored.payload,payload));
    return !prior;
  });
}
function consume(db,id,body){
  assert(eq(id,event)&&Buffer.isBuffer(body)&&body.length<=1024&&eq(hash(body),digest));
  return atomic(db,()=>{
    const prior=db.prepare('SELECT digest FROM dedup WHERE id=?').get(id);
    if(prior){assert(eq(prior.digest,digest));return false}
    const old=db.prepare('SELECT count FROM effect WHERE slot=1').get().count;
    assert.equal(db.prepare('UPDATE effect SET count=count+1 WHERE slot=1').run().changes,1);
    assert.equal(db.prepare('INSERT INTO dedup VALUES(?,?)').run(id,digest).changes,1);
    assert.equal(db.prepare('SELECT count FROM effect WHERE slot=1').get().count,old+1);
    assert(eq(db.prepare('SELECT digest FROM dedup WHERE id=?').get(id)?.digest,digest));
    return true;
  });
}
function fault(db,ddl,fn,unchanged){
  db.exec(ddl);
  try{assert.throws(fn);unchanged()}finally{db.exec('DROP TRIGGER fault')}
}
if(process.argv[2]==='subscriber-crash'){
  const db=open(process.argv[3]);assert(consume(db,event,payload));process.kill(process.pid,'SIGKILL');
}else{
  const root=mkdtempSync(join(tmpdir(),'theatre-outbox-')),resources=ids.map(i=>open(join(root,'r'+i))),publisher=open(join(root,'out')),subpath=join(root,'sub'),subscriber=open(subpath);
  try{
    for(const r of resources)r.exec('CREATE TABLE settled(slot INTEGER PRIMARY KEY CHECK(slot=1),event BLOB NOT NULL,digest BLOB NOT NULL) STRICT');
    publisher.exec('CREATE TABLE outbox(id BLOB PRIMARY KEY,digest BLOB NOT NULL,payload BLOB NOT NULL) STRICT');
    subscriber.exec('CREATE TABLE dedup(id BLOB PRIMARY KEY,digest BLOB NOT NULL) STRICT; CREATE TABLE effect(slot INTEGER PRIMARY KEY CHECK(slot=1),count INTEGER NOT NULL) STRICT; INSERT INTO effect VALUES(1,0)');
    const emptyR=()=>assert.equal(resources[0].prepare('SELECT count(*) c FROM settled').get().c,0);
    fault(resources[0],"CREATE TRIGGER fault BEFORE INSERT ON settled BEGIN SELECT RAISE(IGNORE); END",()=>settle(resources[0],1),emptyR);
    fault(resources[0],"CREATE TRIGGER fault AFTER INSERT ON settled BEGIN UPDATE settled SET digest=zeroblob(32); END",()=>settle(resources[0],1),emptyR);
    const receipts=resources.map((r,i)=>settle(r,i+1));
    assert.deepEqual(settle(resources[0],1),receipts[0]);
    assert.throws(()=>publish(publisher,receipts.slice(0,2)));
    assert.throws(()=>publish(publisher,[receipts[0],receipts[0],receipts[2]]));
    const forged=receipts.map(r=>({i:r.i,sig:Buffer.from(r.sig)}));forged[1].sig[0]^=1;
    assert.throws(()=>publish(publisher,forged));
    const emptyP=()=>assert.equal(publisher.prepare('SELECT count(*) c FROM outbox').get().c,0);
    emptyP();
    fault(publisher,"CREATE TRIGGER fault BEFORE INSERT ON outbox BEGIN SELECT RAISE(IGNORE); END",()=>publish(publisher,receipts),emptyP);
    fault(publisher,"CREATE TRIGGER fault AFTER INSERT ON outbox BEGIN UPDATE outbox SET payload=x'00'; END",()=>publish(publisher,receipts),emptyP);
    assert(publish(publisher,receipts));assert(!publish(publisher,receipts.slice().reverse()));
    const row=publisher.prepare('SELECT id,payload FROM outbox').get();
    assert.throws(()=>consume(subscriber,Buffer.from(row.id),Buffer.from('wrong')));
    const emptyS=()=>{assert.equal(subscriber.prepare('SELECT count FROM effect').get().count,0);assert.equal(subscriber.prepare('SELECT count(*) c FROM dedup').get().c,0)};
    fault(subscriber,"CREATE TRIGGER fault BEFORE INSERT ON dedup BEGIN SELECT RAISE(IGNORE); END",()=>consume(subscriber,event,payload),emptyS);
    fault(subscriber,"CREATE TRIGGER fault AFTER INSERT ON dedup BEGIN UPDATE dedup SET digest=zeroblob(32); END",()=>consume(subscriber,event,payload),emptyS);
    const child=spawnSync(process.execPath,[...process.execArgv,fileURLToPath(import.meta.url),'subscriber-crash',subpath],{encoding:'utf8',timeout:10000});
    assert.ifError(child.error);assert.equal(child.signal,'SIGKILL',child.stderr);
    assert(!consume(subscriber,Buffer.from(row.id),Buffer.from(row.payload)));
    assert.equal(subscriber.prepare('SELECT count FROM effect').get().count,1);
    assert.equal(subscriber.prepare('SELECT count(*) c FROM dedup').get().c,1);
    console.log('THEATRE_SETTLED_OUTBOX_PASS participants=3 write_faults=6 crash_after_effect=1 duplicate_effect=0 guest_atto=0');
  }finally{for(const db of [...resources,publisher,subscriber])db.close();rmSync(root,{recursive:true,force:true})}
}
