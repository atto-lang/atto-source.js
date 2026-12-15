// Trusted pinned descriptor history; not a membership transition protocol.
// Public fixture signing keys. Same signed-quorum wire as Rust reference.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
const domain=Buffer.alloc(16,7),value=Buffer.alloc(32,9);
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const pub=i=>createPublicKey(key(i));
const raw=k=>k.export({format:'der',type:'spki'}).subarray(-32);
function descriptor(ids){
 const sorted=ids.slice().sort((a,b)=>a-b);
 assert(sorted.length>=3&&sorted.length<=31&&new Set(sorted).size===sorted.length);
 const keys=new Map(sorted.map(i=>[i,pub(i)]));
 const digest=createHash('sha256').update('atto-reference-roster-v1').update(domain).update(Buffer.of(sorted.length));
 for(const i of sorted)digest.update(Buffer.alloc(16,i)).update(raw(keys.get(i)));
 return {digest:digest.digest(),keys};
}
const old=descriptor([1,2,3,4,5]),next=descriptor([4,5,6,7,8]);
const pinned=new Map([[1n,old],[2n,next]]);
function message(d,i,b,v){
 const n=Buffer.alloc(8);n.writeBigUInt64BE(b);
 return Buffer.concat([Buffer.from('atto-reference-vote-v1'),Buffer.of(2),domain,d,Buffer.alloc(16,i),n,v]);
}
function certify(version,digest,ballot,v,votes,history=pinned){
 const r=history.get(version);
 if(!r||!Buffer.isBuffer(digest)||!r.digest.equals(digest)||typeof ballot!=='bigint'||ballot<=0n||ballot>0xffffffffffffffffn||!Buffer.isBuffer(v)||v.length!==32||!Array.isArray(votes)||votes.length<=Math.floor(r.keys.size/2)||votes.length>r.keys.size)return false;
 const seen=new Set();
 for(const p of votes){
  if(!p||!r.keys.has(p.id)||seen.has(p.id)||!Buffer.isBuffer(p.sig)||p.sig.length!==64)return false;
  if(!verify(null,message(r.digest,p.id,ballot,v),r.keys.get(p.id),p.sig))return false;
  seen.add(p.id);
 }return true;
}
const ballot=0xffffffffffffffffn;
const votes=r=>[...r.keys.keys()].map(id=>({id,sig:sign(null,message(r.digest,id,ballot,value),key(id))}));
const a=votes(old),b=votes(next);
for(const [version,r,all] of [[1n,old,a],[2n,next,b]]){
 for(let mask=0;mask<32;mask++){const p=all.filter((_,i)=>mask&(1<<i));assert.equal(certify(version,r.digest,ballot,value,p),p.length>=3)}
}
assert(!certify(2n,old.digest,ballot,value,a));assert(!certify(2n,next.digest,ballot,value,a));
assert(!certify(1n,old.digest,ballot,value,[a[0],b[0],b[1]]));
assert(!certify(3n,next.digest,ballot,value,b));assert(!certify(0n,old.digest,ballot,value,a));
assert(!certify(1n,old.digest,0n,value,a));assert(!certify(1n,old.digest,ballot,Buffer.alloc(32,8),a));
assert(!certify(1n,old.digest,ballot,value,[a[0],a[0],a[2]]));
assert(certify(1n,old.digest,ballot,value,a));assert(certify(2n,next.digest,ballot,value,b));
console.log('JS_HISTORICAL_ROSTER_PASS subsets=64 negatives=8 guest_atto=0');

// Authenticated local history witness: root and exact tip are independently
// provisioned by the caller. A root signature is NOT Raft transition authority;
// an external witness must advance the expected tip outside this database.
const rootKey=pub(99),tag=Buffer.from('atto-fixture-voter-history-v1\0'),zero=Buffer.alloc(32);
const hash=b=>createHash('sha256').update(b).digest();
function manifest(version,previous,r){
 const v=Buffer.alloc(8);v.writeBigUInt64BE(version);
 return Buffer.concat([tag,domain,v,previous,Buffer.of(r.keys.size),...[...r.keys].map(([id,k])=>Buffer.concat([Buffer.alloc(16,id),raw(k)]))]);
}
function signed(version,previous,r){
 const body=manifest(version,previous,r);return {body,sig:sign(null,body,key(99)),tip:{version,digest:hash(body)}};
}
function parseRecord(body,sig,version,previous){
 assert(Buffer.isBuffer(body)&&Buffer.isBuffer(sig)&&sig.length===64&&body.length<=tag.length+57+31*48);
 assert(verify(null,body,rootKey,sig));
 let p=0;assert(body.subarray(p,p+=tag.length).equals(tag));assert(body.subarray(p,p+=16).equals(domain));
 assert.equal(body.readBigUInt64BE(p),version);p+=8;
 assert(body.subarray(p,p+=32).equals(previous));
 const count=body[p++];assert(count>=3&&count<=31&&body.length===p+count*48);
 const keys=new Map(),seen=new Set();let last=0;
 const digest=createHash('sha256').update('atto-reference-roster-v1').update(domain).update(Buffer.of(count));
 for(let i=0;i<count;i++){
  const idBytes=body.subarray(p,p+=16),id=idBytes[0],pk=body.subarray(p,p+=32);
  assert(id>last&&idBytes.equals(Buffer.alloc(16,id))&&!seen.has(pk.toString('hex')));
  last=id;seen.add(pk.toString('hex'));digest.update(idBytes).update(pk);
  keys.set(id,createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),pk]),format:'der',type:'spki'}));
 }
 return {keys,digest:digest.digest()};
}
function openRegistry(path){
 const db=new DatabaseSync(path);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
 assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
 assert.equal(db.prepare('PRAGMA synchronous').get().synchronous,2);
 return db;
}
function loadRegistry(db,expected){
 assert(typeof expected.version==='bigint'&&expected.version>=0n&&expected.version<=64n&&Buffer.isBuffer(expected.digest)&&expected.digest.length===32);
 const rows=db.prepare('SELECT version,CASE WHEN length(body)<=2048 THEN body END body,CASE WHEN length(sig)=64 THEN sig END sig FROM roster ORDER BY version LIMIT 65').all();
 assert.equal(BigInt(rows.length),expected.version);
 let prev=zero,version=0n;const history=new Map();
 for(const row of rows){
  version++;assert.equal(BigInt(row.version),version);assert(row.body&&row.sig);
  const body=Buffer.from(row.body),sig=Buffer.from(row.sig);
  history.set(version,parseRecord(body,sig,version,prev));prev=hash(body);
 }
 assert(prev.equals(expected.digest));return history;
}
function appendRegistry(db,expected,record){
 db.exec('BEGIN IMMEDIATE');
 try{
  loadRegistry(db,expected);
  assert.equal(record.tip.version,expected.version+1n);
  parseRecord(record.body,record.sig,record.tip.version,expected.digest);
  assert(hash(record.body).equals(record.tip.digest));
  assert.equal(db.prepare('INSERT INTO roster VALUES(?,?,?)').run(Number(record.tip.version),record.body,record.sig).changes,1);
  loadRegistry(db,record.tip);db.exec('COMMIT');
 }catch(e){if(db.isTransaction)db.exec('ROLLBACK');throw e}
}
const dir=mkdtempSync(join(tmpdir(),'atto-voter-history-'));
let db;
try{
 const path=join(dir,'roster.sqlite');db=openRegistry(path);
 db.exec('CREATE TABLE roster(version INTEGER PRIMARY KEY CHECK(version BETWEEN 1 AND 64),body BLOB NOT NULL CHECK(length(body)<=2048),sig BLOB NOT NULL CHECK(length(sig)=64)) STRICT');
 const empty={version:0n,digest:zero},first=signed(1n,zero,old),small=descriptor([4,5,6]),second=signed(2n,first.tip.digest,small);
 appendRegistry(db,empty,first);
 assert.throws(()=>appendRegistry(db,empty,first)); // stale writer
 assert.throws(()=>loadRegistry(db,second.tip)); // valid older state is not current
 assert.throws(()=>appendRegistry(db,first.tip,{...second,sig:Buffer.alloc(64)}));
 const wrongParent=signed(2n,zero,small);
 assert.throws(()=>appendRegistry(db,first.tip,wrongParent));
 db.exec('CREATE TRIGGER ignore_roster BEFORE INSERT ON roster BEGIN SELECT RAISE(IGNORE); END');
 assert.throws(()=>appendRegistry(db,first.tip,second));loadRegistry(db,first.tip);
 db.exec('DROP TRIGGER ignore_roster');
 appendRegistry(db,first.tip,second);db.close();db=openRegistry(path);
 const history=loadRegistry(db,second.tip);
 assert(certify(1n,old.digest,ballot,value,a,history));
 const smallVotes=votes(small);
 let subsets=0;
 for(let mask=0;mask<8;mask++){
  const subset=smallVotes.filter((_,i)=>mask&(1<<i));
  assert.equal(certify(2n,small.digest,ballot,value,subset,history),subset.length>=2);subsets++;
 }
 assert(!certify(2n,small.digest,ballot,value,a,history));
 assert.throws(()=>loadRegistry(db,first.tip)); // unexpected extra suffix
 db.prepare('UPDATE roster SET sig=zeroblob(64) WHERE version=1').run();
 assert.throws(()=>loadRegistry(db,second.tip));
 db.prepare('UPDATE roster SET sig=? WHERE version=1').run(first.sig);
 db.prepare('DELETE FROM roster WHERE version=1').run();
 assert.throws(()=>loadRegistry(db,second.tip));
 console.log('JS_AUTHENTICATED_ROSTER_REGISTRY_PASS reopen=1 historical=1 three_voter_subsets='+subsets+' stale_tip=1 forged=1 wrong_parent=1 suppressed_write=1 corrupt=1 gap=1 guest_atto=0');
}finally{db?.close();rmSync(dir,{recursive:true,force:true})}
