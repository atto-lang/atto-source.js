// Test-only loopback adapter. One trusted client and one fixed account pair.
// One request per connection, four unsigned big-endian words, EOF delimited.
import {createServer} from 'node:net';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {openBank,validateBank} from './durable-bank-store.mjs';

const [dir, cut] = process.argv.slice(2);
const credit = process.env.ATTO_BANK_ADAPTER
  ? (await import(pathToFileURL(process.env.ATTO_BANK_ADAPTER))).load(dir,'balance')
  : process.env.ATTO_BANK_LLVM_BUILD
  ? createRequire(import.meta.url)(join(dir,'balance.node'))
  : (await import(pathToFileURL(join(dir,'balance.mjs')))).atto_durable_transition_v1;
const db = openBank(dir);
const read = db.prepare('SELECT * FROM bank WHERE id=1');
const prior = db.prepare('SELECT * FROM receipts WHERE op=?');
const write = db.prepare(`UPDATE bank SET debit_balance=debit_balance-?,credit_balance=?
  WHERE id=1 AND epoch=? AND debit_balance>=?`);
const record = db.prepare('INSERT INTO receipts VALUES(?,?,?)');

function apply(frame) {
  const [version,epoch,op,amount] = [0,4,8,12].map(i=>frame.readUInt32BE(i));
  if (version!==1 || !op || !amount) return 'invalid';
  if (read.get().epoch!==epoch) return 'fenced';
  // Simulate authority change after admission, before taking the write lock.
  if (cut==='handoff') {
    const directory = new DatabaseSync(join(dir,'bank.db'));
    try { directory.exec('UPDATE bank SET epoch=epoch+1 WHERE id=1'); }
    finally { directory.close(); }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const state = validateBank(db);
    if (state.epoch!==epoch) return 'fenced';
    const existing = prior.get(op);
    if (existing) return existing.amount===amount ? 'ok '+existing.result : 'conflict';
    if (amount>state.debit_balance) return 'insufficient';
    const next = credit(BigInt(state.credit_balance),1n,BigInt(amount));
    if (next<0n || write.run(amount,next,epoch,amount).changes!==1) return 'rejected';
    if (cut==='after-write') process.kill(process.pid,'SIGKILL');
    if(record.run(op,amount,next).changes!==1)throw Error('receipt suppressed');
    const durable=prior.get(op);
    if(!durable || durable.op!==op || durable.amount!==amount || BigInt(durable.result)!==next)
      throw Error('receipt readback mismatch');
    const checked=validateBank(db);
    if(checked.epoch!==epoch || checked.debit_balance!==state.debit_balance-amount ||
       BigInt(checked.credit_balance)!==next)throw Error('effect readback mismatch');
    if (cut==='before-commit') process.kill(process.pid,'SIGKILL');
    db.exec('COMMIT');
    if (cut==='after-commit') process.kill(process.pid,'SIGKILL');
    return 'ok '+next;
  } catch {
    return 'rejected';
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
}

const server = createServer({allowHalfOpen:true}, socket=>{
  socket.setTimeout(3000,()=>socket.destroy());
  socket.on('error',()=>socket.destroy());
  const frame = Buffer.alloc(16);
  let offset = 0;
  socket.on('data',chunk=>{
    if (offset+chunk.length<=16) chunk.copy(frame,offset);
    offset = Math.min(17,offset+chunk.length);
  });
  socket.on('end',()=>socket.end(offset===16 ? apply(frame) : 'invalid'));
});
server.maxConnections = 4;
process.on('disconnect',()=>process.exit(0));
server.listen(0,'127.0.0.1',()=>process.send(server.address().port));
