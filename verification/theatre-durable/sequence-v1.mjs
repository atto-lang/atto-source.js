// HOST ONLY: single SQLite authority for one stream. No Raft or global rollback anchor.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const MAX=(1n<<64n)-1n, encode=n=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(n);return b};
const decode=b=>{assert(b&&b.length===8);return Buffer.from(b).readBigUInt64BE()};
const eq=(a,b)=>a!=null&&Buffer.from(a).equals(b),hash=b=>createHash('sha256').update(b).digest();
const scope=hash('fixture tenant/topic generation');
function open(path){const d=new DatabaseSync(path);d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000');assert.equal(d.prepare('PRAGMA journal_mode').get().journal_mode,'wal');assert.equal(d.prepare('PRAGMA synchronous').get().synchronous,2);return d}
function atomic(d,f){d.exec('BEGIN IMMEDIATE');try{const r=f();d.exec('COMMIT');return r}catch(e){if(d.isTransaction)d.exec('ROLLBACK');throw e}}
function allocator(d,base){
  if(base!==undefined){d.exec('CREATE TABLE cursor(slot INTEGER PRIMARY KEY CHECK(slot=1),scope BLOB NOT NULL CHECK(length(scope)=32),last BLOB NOT NULL CHECK(length(last)=8)) STRICT; CREATE TABLE event(seq BLOB PRIMARY KEY CHECK(length(seq)=8),op BLOB NOT NULL UNIQUE CHECK(length(op)=16),digest BLOB NOT NULL CHECK(length(digest)=32)) STRICT');d.prepare('INSERT INTO cursor VALUES(1,?,?)').run(scope,encode(base))}
  const last=()=>{const r=d.prepare('SELECT CASE WHEN length(scope)=32 THEN scope END AS scope,CASE WHEN length(last)=8 THEN last END AS last FROM cursor WHERE slot=1').get();assert(r&&eq(r.scope,scope));return decode(r.last)};
  const read=op=>d.prepare('SELECT CASE WHEN length(seq)=8 THEN seq END AS seq,CASE WHEN length(digest)=32 THEN digest END AS digest FROM event WHERE op=?').get(op);
  return {last,allocate(op,body){assert(Buffer.isBuffer(op)&&op.length===16&&Buffer.isBuffer(body)&&body.length<=1024);const digest=hash(body);return atomic(d,()=>{
    const prev=last(),tip=d.prepare('SELECT CASE WHEN length(seq)=8 THEN seq END AS seq FROM event ORDER BY seq DESC LIMIT 1').get();if(tip)assert.equal(decode(tip.seq),prev);
    const prior=read(op);if(prior){const seq=decode(prior.seq);assert(seq>0n&&seq<=prev&&eq(prior.digest,digest));return seq}
    assert(prev<MAX,'sequence exhausted');const seq=prev+1n;
    assert.equal(d.prepare('INSERT INTO event VALUES(?,?,?)').run(encode(seq),op,digest).changes,1);
    assert.equal(d.prepare('UPDATE cursor SET last=? WHERE slot=1 AND last=?').run(encode(seq),encode(prev)).changes,1);
    const stored=read(op);assert(stored&&decode(stored.seq)===seq&&eq(stored.digest,digest)&&last()===seq);return seq;
  })}};
}
const root=mkdtempSync(join(tmpdir(),'atto-seq-'));let d=open(join(root,'db'));const op=i=>Buffer.alloc(16,i),body=Buffer.from('payload');
try{
 let a=allocator(d,MAX-2n);assert.equal(a.allocate(op(1),body),MAX-1n);
 for(const ddl of ["CREATE TRIGGER fault BEFORE UPDATE ON cursor BEGIN SELECT RAISE(IGNORE); END","CREATE TRIGGER fault AFTER INSERT ON event BEGIN UPDATE event SET digest=zeroblob(32) WHERE op=new.op; END"]){d.exec(ddl);assert.throws(()=>a.allocate(op(2),body));assert.equal(a.last(),MAX-1n);assert.equal(d.prepare('SELECT count(*) n FROM event').get().n,1);d.exec('DROP TRIGGER fault')}
 assert.equal(a.allocate(op(2),body),MAX);d.close();d=open(join(root,'db'));a=allocator(d);
 assert.equal(a.allocate(op(2),body),MAX);assert.equal(a.allocate(op(1),body),MAX-1n);assert.throws(()=>a.allocate(op(1),Buffer.from('different')));assert.throws(()=>a.allocate(op(3),body),/exhausted/);
 d.prepare('UPDATE cursor SET last=?').run(encode(MAX-1n));assert.throws(()=>a.allocate(op(3),body));assert.throws(()=>a.allocate(op(1),body));
 assert.equal(d.prepare('SELECT count(*) n FROM event').get().n,2);
 console.log('THEATRE_SEQUENCE_PASS u64_max=1 reopen=1 replay=1 conflicting=1 fault_writes=2 regressed_cursor=1 guest_atto=0');
}finally{d.close();rmSync(root,{recursive:true,force:true})}
