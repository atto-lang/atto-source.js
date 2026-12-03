// Independent Node host wire witness, not an Atto-generated guest.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const MAX = (1n << 63n) - 1n;
const u64 = n => {
  if (typeof n !== 'bigint' || n < 0n || n > MAX) throw new RangeError('noncanonical integer');
  const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b;
};
const bytes = b => { if (!(b instanceof Uint8Array)) throw new TypeError('bytes'); return Buffer.from(b); };
const field = b => { const v = bytes(b); return [u64(BigInt(v.length)), v]; };
const key = s => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(s)) throw new TypeError('scope');
  return field(Buffer.from(s, 'ascii'));
};
const hash = (domain, ...chunks) => createHash('sha256').update(Buffer.concat([...key(domain), ...chunks])).digest();
const scope = (t,a,s,line) => [t,a,s,line].flatMap(key);
const anchor = a => { const b = bytes(a); if (b.length !== 32) throw new RangeError('anchor'); return b; };
const positive = n => { if (typeof n !== 'bigint' || n < 1n) throw new RangeError('positive'); return u64(n); };
const schema = n => { if (typeof n !== 'bigint' || n > 0xffffffffn) throw new RangeError('schema'); return positive(n); };
const bounded = (p,max) => { const b = bytes(p); if (b.length > max) throw new RangeError('payload'); return field(b); };
const genesis = (t,a,s,line) => hash('atto.durable.journal.genesis.v2', ...scope(t,a,s,line));
const event = (prior,v,sc,p) => hash('atto.durable.journal.event.v2',anchor(prior),positive(v),schema(sc),...bounded(p,65536));
const snapshot = (t,a,s,line,v,sc,prior,p) => hash('atto.durable.snapshot.v2',...scope(t,a,s,line),positive(v),schema(sc),anchor(prior),...bounded(p,1048576));
let checks=0;
function equal(a,b){assert.deepEqual(a,b);checks++;}
function different(a,b){assert.notDeepEqual(a,b);checks++;}
function rejects(f){assert.throws(f);checks++;}
const g=genesis('t','a','s','line');
const a=event(g,1n,7n,Buffer.from('abc'));
const b=event(a,2n,8n,Buffer.alloc(0));
const c=event(b,3n,9n,Buffer.from([0xaa]));
equal(c.toString('hex'),'e32f80ece7c131cfcad78001d6fc139d2228c38849dc20c19636e97b6e089a18');
equal(snapshot('t','a','s','line',3n,1n,c,Buffer.from([0,255])).toString('hex'),'a55eae846776bc9799fa7460aaa98af7b3c09bd62bb47244df70ef9268fefe02');
for(const x of [['u','a','s','line'],['t','b','s','line'],['t','a','x','line'],['t','a','s','other']])different(g,genesis(...x));
different(c,event(b,3n,9n,Buffer.from([0xbb])));
different(c,event(b,3n,8n,Buffer.from([0xaa])));
different(c,event(b,4n,9n,Buffer.from([0xaa])));
let chain=g;
for(let n=1;n<=1024;n++){const p=Buffer.alloc(4);p.writeUInt32BE(n);const next=event(chain,BigInt(n),1n,p);different(chain,next);chain=next;}
equal(chain.toString('hex'),'a014a051a7ac540e9845405914a401be83af95c1d2566587913781ca782dda33');
// JavaScript Number cannot distinguish adjacent logical versions at 2^53.
different(event(g,9007199254740992n,1n,Buffer.alloc(0)),event(g,9007199254740993n,1n,Buffer.alloc(0)));
equal(u64(MAX).toString('hex'),'7fffffffffffffff');
// Shared high-version canonical vectors (independent SHA-256 reference).
equal(event(g,9007199254740992n,1n,Buffer.alloc(0)).toString('hex'),'343ba54007823101f33f4033c966f846d1b2bc4c56dad386cf2a71620fb04024');
equal(event(g,9007199254740993n,1n,Buffer.alloc(0)).toString('hex'),'f7210034d9e22ffe733da7818523cc4966a6d3e528d9453b8f3ad4463ad60f4d');
equal(event(g,MAX,0xffffffffn,Buffer.alloc(0)).toString('hex'),'f3d59f61919b4be12b2cc57502f0d8cf884871a188c64aaf546075011aad60f3');
for(const v of [0n,-1n,MAX+1n,9007199254740992,NaN])rejects(()=>event(g,v,1n,Buffer.alloc(0)));
for(const v of [0n,-1n,0x100000000n,1])rejects(()=>event(g,1n,v,Buffer.alloc(0)));
for(const v of ['', 'bad key','é','x'.repeat(129),'a\n'])rejects(()=>genesis(v,'a','s','line'));
rejects(()=>event(g,1n,1n,Buffer.alloc(65537)));
rejects(()=>event(Buffer.alloc(31),1n,1n,Buffer.alloc(0)));
rejects(()=>snapshot('t','a','s','line',3n,1n,c,Buffer.alloc(1048577)));
console.log(`JS_JOURNAL_V2_HOST_PASS|checks=${checks}|chain=${chain.toString('hex')}|guest_atto=0`);
