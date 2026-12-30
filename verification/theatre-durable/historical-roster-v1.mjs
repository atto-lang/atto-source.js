// HOST ONLY: historical immutable subscription roster; fixture keys, no live actor migration.
import assert from 'node:assert/strict';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const h=b=>createHash('sha256').update(b).digest();
const eq=(a,b)=>a!=null&&Buffer.from(a).equals(b);
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),type:'pkcs8',format:'der'});
const pub=i=>createPublicKey(key(i)),raw=i=>pub(i).export({type:'spki',format:'der'}).subarray(12);
const u64=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b};
const tag=Buffer.from('atto-fixture-roster-v1\0'),ackTag=Buffer.from('atto-fixture-roster-ack-v1\0');
const scope=h('fixture tenant/group/topic generation'),A={id:1,epoch:1n,seed:2},B={id:2,epoch:1n,seed:3},A2={id:1,epoch:9007199254740993n,seed:4};
const entry=r=>Buffer.concat([Buffer.alloc(16,r.id),u64(r.epoch),raw(r.seed)]);
function manifest(seq,body,roster){return Buffer.concat([tag,scope,u64(seq),h(body),Buffer.from([roster.length]),...roster.map(entry)])}
function frame(seq,body,roster){const m=manifest(seq,body,roster);return {m,body,sig:sign(null,m,key(1))}}
function parse(m,sig){
  assert(Buffer.isBuffer(m)&&m.length===tag.length+32+8+32+1+112&&Buffer.isBuffer(sig)&&sig.length===64&&verify(null,m,pub(1),sig));
  let off=0;assert(eq(m.subarray(off,off+=tag.length),tag));assert(eq(m.subarray(off,off+=32),scope));
  const seq=m.readBigUInt64BE(off);off+=8;assert(seq===1n||seq===2n);const digest=m.subarray(off,off+=32);assert.equal(m[off++],2);
  const members=[];for(let i=0;i<2;i++){const bytes=m.subarray(off,off+=56),id=bytes[0],epoch=bytes.readBigUInt64BE(16),pk=bytes.subarray(24);assert(eq(bytes.subarray(0,16),Buffer.alloc(16,id))&&id===i+1&&epoch>0n);members.push({bytes,id,epoch,pk})}
  assert(!eq(members[0].pk,members[1].pk));return {seq:Number(seq),digest,members,hash:h(m)};
}
function checkFrame(f){const p=parse(f.m,f.sig);assert(Buffer.isBuffer(f.body)&&f.body.length<=1024&&eq(h(f.body),p.digest));return p}
function ackMessage(p,member){return Buffer.concat([ackTag,p.hash,member.bytes])}
function checkAck(p,a){const member=p.members.find(r=>eq(r.bytes,a.member));assert(member&&Buffer.isBuffer(a.sig)&&a.sig.length===64);const k=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),member.pk]),type:'spki',format:'der'});assert(verify(null,ackMessage(p,member),k,a.sig));return member}
function open(path){const d=new DatabaseSync(path);d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');assert.equal(d.prepare('PRAGMA journal_mode').get().journal_mode,'wal');assert.equal(d.prepare('PRAGMA synchronous').get().synchronous,2);return d}
function atomic(d,f){d.exec('BEGIN IMMEDIATE');try{const r=f();d.exec('COMMIT');return r}catch(e){if(d.isTransaction)d.exec('ROLLBACK');throw e}}
function subscriber(d,r,init=false){
  const identity=entry(r);
  if(init){d.exec('CREATE TABLE owner(slot INTEGER PRIMARY KEY CHECK(slot=1),identity BLOB NOT NULL,count INTEGER NOT NULL) STRICT; CREATE TABLE seen(seq INTEGER PRIMARY KEY,hash BLOB NOT NULL) STRICT');d.prepare('INSERT INTO owner VALUES(1,?,0)').run(identity)}
  const state=()=>{const row=d.prepare('SELECT CASE WHEN length(identity)=56 THEN identity END AS identity,count FROM owner WHERE slot=1').get();assert(row&&eq(row.identity,identity)&&row.count===d.prepare('SELECT count(*) n FROM seen').get().n);return row.count};
  state();return {count:state,consume(f){const p=checkFrame(f),member=p.members.find(m=>eq(m.bytes,identity));assert(member);
    atomic(d,()=>{const before=state(),old=d.prepare('SELECT CASE WHEN length(hash)=32 THEN hash END AS hash FROM seen WHERE seq=?').get(p.seq);if(old){assert(eq(old.hash,p.hash));return}
      assert.equal(d.prepare('INSERT INTO seen VALUES(?,?)').run(p.seq,p.hash).changes,1);assert.equal(d.prepare('UPDATE owner SET count=count+1 WHERE slot=1').run().changes,1);
      assert(eq(d.prepare('SELECT hash FROM seen WHERE seq=?').get(p.seq)?.hash,p.hash));assert.equal(state(),before+1)});
    return {member:identity,sig:sign(null,ackMessage(p,member),key(r.seed))}}};
}
function publisher(d,init=false){
  if(init)d.exec('CREATE TABLE event(seq INTEGER PRIMARY KEY,m BLOB NOT NULL,sig BLOB NOT NULL,pruned INTEGER NOT NULL CHECK(pruned IN (0,1))) STRICT; CREATE TABLE ack(seq INTEGER,member BLOB,sig BLOB NOT NULL,PRIMARY KEY(seq,member)) STRICT');
  const load=seq=>{const r=d.prepare('SELECT CASE WHEN length(m)=? THEN m END AS m,CASE WHEN length(sig)=64 THEN sig END AS sig,pruned FROM event WHERE seq=?').get(tag.length+185,seq);assert(r&&r.m&&r.sig);const p=parse(Buffer.from(r.m),Buffer.from(r.sig));assert.equal(p.seq,seq);return {...p,pruned:r.pruned}};
  return {publish(f){const p=checkFrame(f);atomic(d,()=>{assert.equal(d.prepare('INSERT INTO event VALUES(?,?,?,0)').run(p.seq,f.m,f.sig).changes,1);const stored=load(p.seq);assert(eq(stored.hash,p.hash)&&stored.pruned===0)})},ack(seq,a){atomic(d,()=>{const p=load(seq);checkAck(p,a);d.prepare('INSERT OR IGNORE INTO ack VALUES(?,?,?)').run(seq,a.member,a.sig);assert(eq(d.prepare('SELECT CASE WHEN length(sig)=64 THEN sig END AS sig FROM ack WHERE seq=? AND member=?').get(seq,a.member)?.sig,a.sig))})},prune(seq){return atomic(d,()=>{const p=load(seq),rows=d.prepare('SELECT CASE WHEN length(member)=56 THEN member END AS member,CASE WHEN length(sig)=64 THEN sig END AS sig FROM ack WHERE seq=? LIMIT 3').all(seq);if(rows.length!==p.members.length)return false;
    const ids=new Set();for(const r of rows){assert(r.member&&r.sig);const m=checkAck(p,{member:Buffer.from(r.member),sig:Buffer.from(r.sig)});assert(!ids.has(m.id));ids.add(m.id)}
    if(!p.pruned)assert.equal(d.prepare('UPDATE event SET pruned=1 WHERE seq=?').run(seq).changes,1);const stored=load(seq);assert(stored.pruned===1&&eq(stored.hash,p.hash));return true})},load};
}
const root=mkdtempSync(join(tmpdir(),'atto-roster-'));let d=open(join(root,'pub'));const a=open(join(root,'a')),b=open(join(root,'b')),a2=open(join(root,'a2'));
try{
  const old=frame(1n,Buffer.from('old event'),[A,B]),fresh=frame(2n,Buffer.from('new event'),[A2,B]);
  assert.equal(h(old.m).toString('hex'),'0b4230cc5769643424087bf3c04de39f0b0385b676ae4534188f9a293365f93d');
  let p=publisher(d,true);p.publish(old);p.publish(fresh);
  const sa=subscriber(a,A,true),sb=subscriber(b,B,true),sn=subscriber(a2,A2,true);
  assert.throws(()=>subscriber(a,A2));assert.throws(()=>sn.consume(old));assert.throws(()=>sa.consume(fresh));
  assert.throws(()=>sa.consume({...old,body:Buffer.from('changed')}));assert.throws(()=>p.publish(frame(1n,old.body,[A2,B])));
  const newer=sn.consume(fresh);p.ack(2,newer);assert.throws(()=>p.ack(1,newer));p.ack(1,sb.consume(old));assert(!p.prune(1));
  d.close();d=open(join(root,'pub'));p=publisher(d);assert(!p.prune(1));
  const historical=sa.consume(old);p.ack(1,historical);assert(p.prune(1));assert(p.prune(1));
  assert.deepEqual(sa.consume(old),historical);assert.equal(sa.count(),1);
  p.ack(2,sb.consume(fresh));assert(p.prune(2));assert.equal(sb.count(),2);assert.equal(sn.count(),1);
  // A corrupted retained receipt may never authorize prune, even after a prior success.
  d.prepare('UPDATE ack SET sig=zeroblob(64) WHERE seq=1 AND member=?').run(entry(A));assert.throws(()=>p.prune(1));
  console.log('THEATRE_ROSTER_HOST_PASS historical=1 reopen=1 cross_epoch=1 wrong_store=1 replay=1 corrupt_ack=1 guest_atto=0');
}finally{d.close();a.close();b.close();a2.close();rmSync(root,{recursive:true,force:true})}
