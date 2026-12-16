// Fixed-roster single-slot crash-fault witness. Real independent processes
// and SQLite stores; trusted local IPC, unique ballot owners, no Raft.
import assert from 'node:assert/strict';
import {createPrivateKey,createPublicKey,createHash,sign,verify} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,openSync,closeSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const ids=[1,2,3,4,5],domain=Buffer.alloc(16,7),max=(1n<<64n)-1n;
const key=i=>createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.alloc(32,i)]),format:'der',type:'pkcs8'});
const pubs=ids.map(i=>createPublicKey(key(i))),id=i=>Buffer.alloc(16,i);
const raw=pubs.map(k=>k.export({format:'der',type:'spki'}).subarray(-32));
const roster=createHash('sha256').update(Buffer.concat([Buffer.from('atto-reference-roster-v1'),domain,Buffer.from([5]),...ids.flatMap(i=>[id(i),raw[i-1]])])).digest();
const u64=b=>{let a=Buffer.alloc(8);a.writeBigUInt64BE(BigInt(b));return a};
const validBallot=b=>typeof b==='string'&&/^[1-9][0-9]{0,19}$/.test(b)&&BigInt(b)<=max;
const validValue=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const message=(kind,i,b,prior,value)=>Buffer.concat([Buffer.from('atto-reference-vote-v1'),Buffer.of(kind),domain,roster,id(i),u64(b),...(kind===1?(prior?[Buffer.of(1),u64(prior.b),Buffer.from(prior.v,'hex')]:[Buffer.of(0)]):[Buffer.from(value,'hex')])]);
function verified(kind,b,rs,value){
    if(!validBallot(b)||!Array.isArray(rs)||rs.length<3||rs.length>5)return false;
    const seen=new Set();
    return rs.every(r=>{
        if(!r||!ids.includes(r.i)||seen.has(r.i)||r.b!==b||typeof r.sig!=='string'||!/^[0-9a-f]{128}$/.test(r.sig))return false;
        seen.add(r.i);
        if(kind===1&&r.prior!==null&&(!r.prior||!validBallot(r.prior.b)||BigInt(r.prior.b)>BigInt(b)||!validValue(r.prior.v)))return false;
        if(kind===2&&(r.v!==value||!validValue(value)))return false;
        return verify(null,message(kind,r.i,b,r.prior,r.v),pubs[r.i-1],Buffer.from(r.sig,'hex'));
    });
}
function choose(b,proof,fallback){
    if(!validValue(fallback)||!verified(1,b,proof))throw Error('invalid proof');
    let hi=0n,value=fallback;const accepted=new Map();
    for(const r of proof)if(r.prior){const p=r.prior;if(accepted.has(p.b)&&accepted.get(p.b)!==p.v)throw Error('conflicting prior');accepted.set(p.b,p.v);if(BigInt(p.b)>hi){hi=BigInt(p.b);value=p.v}}
    return value;
}
function worker(path,i,op,req){
    assert(ids.includes(i));
    if(op==='init'){const f=openSync(path,'wx',0o600);closeSync(f)}else if(!existsSync(path))throw Error('missing voter');
    const db=new DatabaseSync(path);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000');
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
    assert.equal(db.prepare('PRAGMA synchronous').get().synchronous,2);
    try{
        db.exec('BEGIN IMMEDIATE');
        if(op==='init'){
            db.exec('CREATE TABLE state(slot INTEGER PRIMARY KEY CHECK(slot=1),domain BLOB NOT NULL,roster BLOB NOT NULL,signer INTEGER NOT NULL,promise BLOB NOT NULL,accepted BLOB,value BLOB,CHECK((accepted IS NULL)=(value IS NULL))) STRICT');
            db.prepare('INSERT INTO state VALUES(1,?,?,?, ?,NULL,NULL)').run(domain,roster,i,u64(0));db.exec('COMMIT');return {ok:true};
        }
        const read=()=>db.prepare("SELECT CASE WHEN length(domain)=16 AND typeof(domain)='blob' THEN domain END AS domain, CASE WHEN length(roster)=32 AND typeof(roster)='blob' THEN roster END AS roster, signer, CASE WHEN length(promise)=8 AND typeof(promise)='blob' THEN promise END AS promise, CASE WHEN accepted IS NULL THEN NULL WHEN length(accepted)=8 AND typeof(accepted)='blob' THEN accepted ELSE x'' END AS accepted, CASE WHEN value IS NULL THEN NULL WHEN length(value)=32 AND typeof(value)='blob' THEN value ELSE x'' END AS value FROM state WHERE slot=1").get();
        const r=read();
        assert(r&&Buffer.from(r.domain).equals(domain)&&Buffer.from(r.roster).equals(roster)&&r.signer===i);
        assert(r.promise&&r.promise.length===8&&(r.accepted===null)===(r.value===null));
        if(r.accepted!==null)assert(r.accepted.length===8&&r.value.length===32);
        const promise=Buffer.from(r.promise).readBigUInt64BE(),prior=r.accepted===null?null:{b:Buffer.from(r.accepted).readBigUInt64BE().toString(),v:Buffer.from(r.value).toString('hex')};
        if(prior&&(!validBallot(prior.b)||BigInt(prior.b)>promise||!validValue(prior.v)))throw Error('corruption');
        const b=req.b;if(!validBallot(b))throw Error('bad ballot');
        let result;
        if(op==='prepare'){
            if(BigInt(b)<promise)throw Error('stale ballot');
            assert.equal(db.prepare('UPDATE state SET promise=? WHERE slot=1').run(u64(b)).changes,1);result={i,b,prior};
        }else if(op==='accept'){
            if(BigInt(b)!==promise||choose(b,req.proof,req.v)!==req.v||prior?.b===b&&prior.v!==req.v)throw Error('invalid accept');
            assert.equal(db.prepare('UPDATE state SET accepted=?,value=? WHERE slot=1').run(u64(b),Buffer.from(req.v,'hex')).changes,1);result={i,b,v:req.v};
        }else throw Error('unknown op');
        const stored=read();
        assert(stored&&Buffer.from(stored.domain).equals(domain)&&Buffer.from(stored.roster).equals(roster)&&stored.signer===i);
        assert.deepEqual(Buffer.from(stored.promise),u64(b));
        const expected=op==='prepare'?prior:{b,v:req.v};
        if(expected){assert.deepEqual(Buffer.from(stored.accepted),u64(expected.b));assert.deepEqual(Buffer.from(stored.value),Buffer.from(expected.v,'hex'))}
        else {assert.equal(stored.accepted,null);assert.equal(stored.value,null)}
        db.exec('COMMIT');
        if(req.crash)process.kill(process.pid,'SIGKILL');
        const sig=sign(null,message(op==='prepare'?1:2,i,b,result.prior,result.v),key(i)).toString('hex');
        return {...result,sig};
    }finally{if(db.isTransaction)db.exec('ROLLBACK');db.close()}
}
if(process.argv[2]==='worker'){
    try{console.log(JSON.stringify(worker(process.argv[3],Number(process.argv[4]),process.argv[5],JSON.parse(process.argv[6]))))}
    catch(e){console.log(JSON.stringify({error:String(e)}))}
}else{
    const root=mkdtempSync(join(tmpdir(),'five-voter-')),a='08'.repeat(32),b='09'.repeat(32);
    function call(i,op,req={},crash=false){
        const r=spawnSync(process.execPath,[...process.execArgv,fileURLToPath(import.meta.url),'worker',join(root,'v'+i),String(i),op,JSON.stringify(req)],{encoding:'utf8',timeout:10000});
        assert.ifError(r.error);
        if(crash){assert.equal(r.signal,'SIGKILL');assert.equal(r.stdout,'');return null}
        assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
    }
    try{
        for(const i of ids)assert(call(i,'init').ok);
        const fault=new DatabaseSync(join(root,'v1'));
        function rejectWrite(ddl,op,req){
            const before=fault.prepare('SELECT * FROM state').get();
            fault.exec(ddl);
            try{assert(call(1,op,req).error);assert.deepEqual(fault.prepare('SELECT * FROM state').get(),before)}
            finally{fault.exec('DROP TRIGGER fault')}
        }
        rejectWrite("CREATE TRIGGER fault BEFORE UPDATE ON state BEGIN SELECT RAISE(IGNORE); END;",'prepare',{b:'1'});
        rejectWrite("CREATE TRIGGER fault AFTER UPDATE OF promise ON state BEGIN UPDATE state SET promise=zeroblob(8); END;",'prepare',{b:'1'});
        const first=[1,2,3].map(i=>call(i,'prepare',{b:'1'}));assert(verified(1,'1',first));
        assert(call(1,'accept',{b:'1',v:a,proof:first.slice(0,2)}).error);
        rejectWrite("CREATE TRIGGER fault BEFORE UPDATE ON state BEGIN SELECT RAISE(IGNORE); END;",'accept',{b:'1',v:a,proof:first});
        rejectWrite("CREATE TRIGGER fault AFTER UPDATE OF accepted ON state BEGIN UPDATE state SET value=zeroblob(32); END;",'accept',{b:'1',v:a,proof:first});
        fault.close();
        call(3,'accept',{b:'1',v:a,proof:first,crash:true},true);
        const old=[1,2,3].map(i=>call(i,'accept',{b:'1',v:a,proof:first}));assert(verified(2,'1',old,a));assert(!verified(2,'1',old.slice(0,2),a));
        assert(call(1,'accept',{b:'1',v:b,proof:first}).error);
        const high=max.toString(),second=[3,4,5].map(i=>call(i,'prepare',{b:high}));assert(verified(1,high,second));assert.equal(choose(high,second,b),a);
        assert(call(3,'prepare',{b:'1'}).error);assert(call(3,'accept',{b:'1',v:a,proof:first}).error);
        assert(call(4,'accept',{b:high,v:b,proof:second}).error);
        const forged=structuredClone(second);forged[1].sig='00'.repeat(64);assert(call(4,'accept',{b:high,v:a,proof:forged}).error);
        const next=[3,4,5].map(i=>call(i,'accept',{b:high,v:a,proof:second}));assert(verified(2,high,next,a));
        assert(!verified(2,high,next,b));assert(!verified(2,high,[next[0],next[0],next[2]],a));
        const corrupt=new DatabaseSync(join(root,'v5'));corrupt.exec("UPDATE state SET promise=zeroblob(1048576)");corrupt.close();
        assert(call(5,'prepare',{b:high}).error);
        console.log('JS_VOTER_READBACK_PASS suppressed=2 rewritten=2 oversized=1 guest_atto=0');
        console.log('JS_FIVE_VOTER_PROCESS_PASS voters=5 quorum=3 crash_after_accept=1 takeover=1 guest_atto=0');
    }finally{rmSync(root,{recursive:true,force:true})}
}
