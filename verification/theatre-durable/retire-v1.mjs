// HOST ONLY: one fixed subscription, bounded immutable obligations, trusted enrollment.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createPrivateKey,createPublicKey,sign,verify} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),type:'pkcs8',format:'der'});
const pub=i=>createPublicKey(key(i)),msg=(kind,n)=>Buffer.from(`atto-retire-fixture-v1:topic-a:epoch-1:${kind}:${n}`);
const signed=(kind,n,i)=>sign(null,msg(kind,n),key(i));
const check=(kind,n,i,s)=>assert(Buffer.isBuffer(s)&&s.length===64&&verify(null,msg(kind,n),pub(i),s));
const eq=(x,y)=>x!=null&&Buffer.from(x).equals(y);
function open(path){const d=new DatabaseSync(path);d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');assert.equal(d.prepare('PRAGMA journal_mode').get().journal_mode,'wal');assert.equal(d.prepare('PRAGMA synchronous').get().synchronous,2);return d}
function tx(d,f){d.exec('BEGIN IMMEDIATE');try{const r=f();d.exec('COMMIT');return r}catch(e){if(d.isTransaction)d.exec('ROLLBACK');throw e}}
function publisher(d,init=false){
 if(init)d.exec('CREATE TABLE state(slot INTEGER PRIMARY KEY CHECK(slot=1),phase INTEGER NOT NULL,cut INTEGER NOT NULL,receipt BLOB) STRICT; INSERT INTO state VALUES(1,0,0,NULL); CREATE TABLE ack(n INTEGER PRIMARY KEY,sig BLOB NOT NULL) STRICT');
 const state=()=>{const r=d.prepare('SELECT phase,cut,receipt FROM state WHERE slot=1').get();assert(r&&[0,1,2].includes(r.phase)&&Number.isInteger(r.cut)&&r.cut>=0&&r.cut<=3);if(r.phase===2)check('fenced',r.cut,2,Buffer.from(r.receipt));else assert.equal(r.receipt,null);return r};
 const drained=cut=>{const rows=d.prepare('SELECT n,sig FROM ack ORDER BY n LIMIT 4').all();assert(rows.length<=cut);for(const r of rows){assert(r.n>=1&&r.n<=cut);check('effect',r.n,2,Buffer.from(r.sig))}return rows.length===cut};
 return {state,delivery(n){const r=state();assert(Number.isInteger(n)&&n>=1&&n<=r.cut&&r.phase!==2);return signed('event',n,1)},admit(){return tx(d,()=>{const r=state();assert.equal(r.phase,0);assert(r.cut<3);assert.equal(d.prepare('UPDATE state SET cut=cut+1 WHERE slot=1').run().changes,1);assert.equal(state().cut,r.cut+1);return r.cut+1})},close(){return tx(d,()=>{const r=state();if(r.phase===0){assert.equal(d.prepare('UPDATE state SET phase=1 WHERE slot=1').run().changes,1);assert.equal(state().phase,1);assert.equal(state().cut,r.cut)}return r.cut})},ack(n,sig){check('effect',n,2,sig);tx(d,()=>{const r=state();assert(n>=1&&n<=r.cut);d.prepare('INSERT OR IGNORE INTO ack VALUES(?,?)').run(n,sig);assert(eq(d.prepare('SELECT sig FROM ack WHERE n=?').get(n)?.sig,sig))})},fenceRequest(){const r=state();assert.equal(r.phase,1);assert(drained(r.cut));return {cut:r.cut,sig:signed('fence',r.cut,1)}},retire(receipt){return tx(d,()=>{const r=state();assert(r.phase>=1&&drained(r.cut));check('fenced',r.cut,2,receipt);if(r.phase===2){assert(eq(r.receipt,receipt));return false}assert.equal(d.prepare('UPDATE state SET phase=2,receipt=? WHERE slot=1').run(receipt).changes,1);const next=state();assert.equal(next.phase,2);assert.equal(next.cut,r.cut);assert(eq(next.receipt,receipt));return true})}};
}
function subscriber(d,init=false){
 if(init)d.exec('CREATE TABLE state(slot INTEGER PRIMARY KEY CHECK(slot=1),fence INTEGER,count INTEGER NOT NULL) STRICT; INSERT INTO state VALUES(1,NULL,0); CREATE TABLE seen(n INTEGER PRIMARY KEY) STRICT');
 const state=()=>{const r=d.prepare('SELECT fence,count FROM state WHERE slot=1').get(),rows=d.prepare('SELECT n FROM seen ORDER BY n LIMIT 4').all().map(x=>x.n);assert(r&&r.count===rows.length&&rows.every(n=>n>=1&&n<=3));if(r.fence!==null)assert(r.fence===r.count&&rows.every((n,i)=>n===i+1));return {...r,rows}};
 return {state,consume(n,sig){assert(Number.isInteger(n)&&n>=1&&n<=3);check('event',n,1,sig);tx(d,()=>{const r=state();assert.equal(r.fence,null);if(r.rows.includes(n))return;assert.equal(d.prepare('INSERT INTO seen VALUES(?)').run(n).changes,1);assert.equal(d.prepare('UPDATE state SET count=count+1 WHERE slot=1').run().changes,1);assert.deepEqual(state(),{fence:null,count:r.count+1,rows:[...r.rows,n].sort((a,b)=>a-b)})});return signed('effect',n,2)},fence(req){check('fence',req.cut,1,req.sig);tx(d,()=>{const r=state();assert(r.count===req.cut&&r.rows.every((n,i)=>n===i+1));if(r.fence!==null){assert.equal(r.fence,req.cut);return}assert.equal(d.prepare('UPDATE state SET fence=? WHERE slot=1').run(req.cut).changes,1);assert.deepEqual(state(),{...r,fence:req.cut})});return signed('fenced',req.cut,2)}};
}
const root=mkdtempSync(join(tmpdir(),'atto-retire-'));let pd=open(join(root,'p')),sd=open(join(root,'s'));
try{
 let p=publisher(pd,true),s=subscriber(sd,true);assert.equal(p.admit(),1);assert.equal(p.admit(),2);assert.equal(p.close(),2);assert.throws(()=>p.admit());assert.throws(()=>p.fenceRequest());
 const first=p.delivery(1),second=p.delivery(2);assert.throws(()=>p.delivery(3));assert.throws(()=>s.consume(3,first));p.ack(2,s.consume(2,second));assert.throws(()=>p.fenceRequest());p.ack(1,s.consume(1,first));const req=p.fenceRequest();assert.throws(()=>s.fence({...req,cut:1}));assert.throws(()=>p.retire(signed('fenced',2,1)));
 sd.exec('CREATE TRIGGER fault BEFORE UPDATE OF fence ON state BEGIN SELECT RAISE(IGNORE); END');assert.throws(()=>s.fence(req));assert.equal(s.state().fence,null);sd.exec('DROP TRIGGER fault');
 const receipt=s.fence(req);sd.close();sd=open(join(root,'s'));s=subscriber(sd);assert.deepEqual(s.fence(req),receipt);assert.throws(()=>s.consume(1,first));assert.throws(()=>s.consume(2,second));
 pd.close();pd=open(join(root,'p'));p=publisher(pd);assert.equal(p.state().phase,1);assert.deepEqual(p.fenceRequest(),req);pd.exec('CREATE TRIGGER fault AFTER UPDATE OF phase ON state BEGIN UPDATE state SET receipt=zeroblob(64); END');assert.throws(()=>p.retire(receipt));assert.equal(p.state().phase,1);pd.exec('DROP TRIGGER fault');
 assert(p.retire(receipt));assert(!p.retire(receipt));assert.equal(p.state().phase,2);assert.throws(()=>p.admit());assert.equal(s.state().count,2);
 console.log('THEATRE_RETIRE_HOST_PASS drain=1 forged=2 suppressed=1 rewritten=1 reopen=2 late_delivery=2 guest_atto=0');
}finally{pd.close();sd.close();rmSync(root,{recursive:true,force:true})}
