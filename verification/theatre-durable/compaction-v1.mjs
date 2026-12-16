// HOST ONLY: bounded immutable authenticated stream; not production Ensemble.
import assert from 'node:assert/strict';
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const pubs=[1,2,3].map(i=>createPublicKey(key(i)));
const msg=(kind,seq,id)=>Buffer.from(`atto-fixture-compaction-v1:${kind}:stream-a:${seq}:${id}`);
const valid=n=>Number.isInteger(n)&&n>=1&&n<=3;
const signed=(seq)=>({seq,sig:sign(null,msg('event',seq,0),key(1))});
const ack=(seq,id)=>({seq,id,sig:sign(null,msg('ack',seq,id),key(id))});
function open(path){const d=new DatabaseSync(path);d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');assert.equal(d.prepare('PRAGMA journal_mode').get().journal_mode,'wal');assert.equal(d.prepare('PRAGMA synchronous').get().synchronous,2);return d}
function atomic(d,f){d.exec('BEGIN IMMEDIATE');try{const r=f();d.exec('COMMIT');return r}catch(e){if(d.isTransaction)d.exec('ROLLBACK');throw e}}
function subscriber(d,id,init=false){
  if(init){d.exec('CREATE TABLE state(id INTEGER PRIMARY KEY,wm INTEGER NOT NULL,count INTEGER NOT NULL) STRICT; CREATE TABLE dedup(seq INTEGER PRIMARY KEY) STRICT');d.prepare('INSERT INTO state VALUES(?,0,0)').run(id)}
  const state=()=>{const rows=d.prepare('SELECT * FROM state LIMIT 2').all();const s=rows[0];assert(rows.length===1&&s.id===id&&s.wm>=0&&s.wm<=s.count&&s.count<=3);return {...s}};
  const snapshot=()=>{const s=state(),seqs=d.prepare('SELECT seq FROM dedup ORDER BY seq LIMIT 4').all().map(r=>r.seq);assert(seqs.every(seq=>valid(seq)&&seq>s.wm)&&s.count===s.wm+seqs.length);return {s,seqs}};
  const requireSnapshot=(s,seqs)=>assert.deepEqual(snapshot(),{s,seqs});
  return {consume(frame,cut=()=>{}){const {seq,sig}=frame;assert(valid(seq)&&verify(null,msg('event',seq,0),pubs[0],sig));
    atomic(d,()=>{const {s:old,seqs}=snapshot();if(seq<=old.wm||seqs.includes(seq))return;
      assert.equal(d.prepare('INSERT INTO dedup VALUES(?)').run(seq).changes,1);
      assert.equal(d.prepare('UPDATE state SET count=count+1 WHERE id=?').run(id).changes,1);
      requireSnapshot({...old,count:old.count+1},[...seqs,seq].sort((a,b)=>a-b));
      cut('before');
    });cut('after');return ack(seq,id)},compact(){return atomic(d,()=>{const {s:old,seqs}=snapshot();let wm=old.wm;while(seqs.includes(wm+1))wm++;
      assert.equal(d.prepare('UPDATE state SET wm=? WHERE id=?').run(wm,id).changes,1);
      assert.equal(d.prepare('DELETE FROM dedup WHERE seq<=?').run(wm).changes,wm-old.wm);requireSnapshot({...old,wm},seqs.filter(seq=>seq>wm));return wm})},state};
}
function publisher(d,init=false){
  if(init)d.exec('CREATE TABLE outbox(seq INTEGER PRIMARY KEY) STRICT; CREATE TABLE acks(seq INTEGER,id INTEGER,sig BLOB NOT NULL,PRIMARY KEY(seq,id)) STRICT; INSERT INTO outbox VALUES(1),(2),(3)');
  return {ack(a){assert(valid(a.seq)&&[2,3].includes(a.id)&&verify(null,msg('ack',a.seq,a.id),pubs[a.id-1],a.sig));atomic(d,()=>{d.prepare('INSERT OR IGNORE INTO acks VALUES(?,?,?)').run(a.seq,a.id,a.sig);const stored=d.prepare('SELECT CASE WHEN length(sig)=64 THEN sig END AS sig FROM acks WHERE seq=? AND id=?').get(a.seq,a.id);assert(stored?.sig&&Buffer.from(stored.sig).equals(a.sig))})},prune(seq){assert(valid(seq));return atomic(d,()=>{const rows=d.prepare('SELECT id,CASE WHEN length(sig)=64 THEN sig END AS sig FROM acks WHERE seq=? ORDER BY id').all(seq);if(rows.length!==2)return false;for(const [j,r] of rows.entries())assert(r.id===j+2&&r.sig&&verify(null,msg('ack',seq,r.id),pubs[r.id-1],r.sig));d.prepare('DELETE FROM outbox WHERE seq=?').run(seq);assert(!d.prepare('SELECT seq FROM outbox WHERE seq=?').get(seq));return true})}};
}
if(process.argv[2]==='ack-worker'){
  const db=open(process.argv[3]);try{
    const s=subscriber(db,2);
    const a=s.consume(signed(1),where=>{if(where===process.argv[4])process.kill(process.pid,'SIGKILL')});
    console.log(a.sig.toString('hex'));
  }finally{db.close()}
}else{
for(const cut of ['before','after']){
  const dir=mkdtempSync(join(tmpdir(),'atto-ack-crash-'));
  try{
    const sp=join(dir,'subscriber'),pp=join(dir,'publisher');
    let db=open(sp);subscriber(db,2,true);db.close();
    const pd=open(pp);try{
      const p=publisher(pd,true);
      const child=spawnSync(process.execPath,[...process.execArgv,fileURLToPath(import.meta.url),'ack-worker',sp,cut],{encoding:'utf8',timeout:10000});
      assert.ifError(child.error);assert.equal(child.signal,'SIGKILL');assert.equal(child.stdout,'');
      db=open(sp);try{
        const s=subscriber(db,2);assert.equal(s.state().count,cut==='after'?1:0);
        assert(!p.prune(1));const a=s.consume(signed(1));p.ack(a);assert(!p.prune(1));
        assert.equal(s.state().count,1);assert.equal(s.compact(),1);
        p.ack(s.consume(signed(1)));assert.equal(s.state().count,1);
        // Subscriber 3 is independently persisted, not synthesized by publisher.
        const db3=open(join(dir,'subscriber3'));try{p.ack(subscriber(db3,3,true).consume(signed(1)))}finally{db3.close()}
        assert(p.prune(1));assert.equal(s.state().count,1);
      }finally{db.close()}
    }finally{pd.close()}
  }finally{rmSync(dir,{recursive:true,force:true})}
}
console.log('THEATRE_SUBSCRIBER_SIGKILL_PASS cuts=2 dedup=2 ack_before_commit=0 guest_atto=0');
const root=mkdtempSync(join(tmpdir(),'atto-compaction-'));let a=open(join(root,'a')),b=open(join(root,'b')),p=open(join(root,'p'));
try{
  let s=subscriber(a,2,true);const t=subscriber(b,3,true);let pub=publisher(p,true);const frames=[1,2,3].map(signed);
  pub.ack(s.consume(frames[2]));pub.ack(s.consume(frames[0]));
  // Trigger attempts to delete the still-uncovered event while compacting the prefix.
  a.exec('CREATE TRIGGER fault AFTER DELETE ON dedup BEGIN DELETE FROM dedup WHERE seq=3; END');
  assert.throws(()=>s.compact());assert.equal(s.state().wm,0);assert.equal(a.prepare('SELECT count(*) n FROM dedup').get().n,2);a.exec('DROP TRIGGER fault');
  assert.equal(s.compact(),1);assert.equal(s.state().count,2);assert(!pub.prune(1));
  assert.throws(()=>pub.ack({...ack(1,2),id:3}));assert.throws(()=>s.consume({...frames[0],seq:2}));
  a.exec('CREATE TRIGGER fault BEFORE UPDATE OF wm ON state BEGIN SELECT RAISE(IGNORE); END');
  a.exec('CREATE TRIGGER rewrite AFTER INSERT ON dedup BEGIN DELETE FROM dedup WHERE seq=3; END');
  assert.throws(()=>s.consume(frames[1]));assert.equal(s.state().count,2);a.exec('DROP TRIGGER rewrite');
  pub.ack(s.consume(frames[1]));assert.throws(()=>s.compact());assert.equal(s.state().wm,1);a.exec('DROP TRIGGER fault');
  assert.equal(s.compact(),3);a.close();a=open(join(root,'a'));s=subscriber(a,2);
  assert.equal(s.state().wm,3);
  a.exec('UPDATE state SET wm=2');assert.throws(()=>s.consume(frames[2]));assert.throws(()=>s.compact());a.exec('UPDATE state SET wm=3');
  for(const f of frames)pub.ack(s.consume(f));assert.equal(s.state().count,3);
  for(const f of frames)pub.ack(t.consume(f));
  p.close();p=open(join(root,'p'));pub=publisher(p);
  const good=ack(1,3).sig;p.prepare('UPDATE acks SET sig=zeroblob(64) WHERE seq=1 AND id=3').run();
  assert.throws(()=>pub.prune(1));assert.throws(()=>pub.ack(ack(1,3)));assert(p.prepare('SELECT seq FROM outbox WHERE seq=1').get());
  p.prepare('UPDATE acks SET sig=? WHERE seq=1 AND id=3').run(good);
  for(const f of frames)assert(pub.prune(f.seq));assert.equal(t.compact(),3);
  console.log('THEATRE_COMPACTION_ACK_RECOVERY_PASS corrupt_ack=1 reopen=1 guest_atto=0');
  for(const f of frames){s.consume(f);t.consume(f)}assert.equal(s.state().count,3);assert.equal(t.state().count,3);
  assert.equal(p.prepare('SELECT count(*) n FROM outbox').get().n,0);
  console.log('THEATRE_COMPACTION_INTEGRITY_PASS future_delete=1 lost_marker=1 regressed_watermark=1 guest_atto=0');
  console.log('THEATRE_COMPACTION_HOST_PASS subscribers=2 events=3 gap=1 restart=1 forged_ack=1 suppressed_watermark=1 late_replays=6 guest_atto=0');
}finally{a.close();b.close();p.close();rmSync(root,{recursive:true,force:true})}

}
