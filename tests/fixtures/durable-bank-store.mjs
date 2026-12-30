// Trusted local test directory, explicit provision versus recovery. No
// production storage API or protection against an administrator replacing files.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {join} from 'node:path';

export function provisionBank(dir) {
  const path=join(dir,'bank.db');
  closeSync(openSync(path,'wx',0o600));
  const db=new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      BEGIN IMMEDIATE;
      CREATE TABLE bank (
        id INTEGER PRIMARY KEY CHECK(id=1), epoch INTEGER NOT NULL CHECK(epoch>0),
        debit_balance INTEGER NOT NULL CHECK(debit_balance>=0),
        credit_balance INTEGER NOT NULL CHECK(credit_balance>=0),
        CHECK(debit_balance+credit_balance=1000)
      ) STRICT;
      INSERT INTO bank VALUES(1,1,1000,0);
      CREATE TABLE receipts (
        op INTEGER PRIMARY KEY CHECK(op>0),
        amount INTEGER NOT NULL CHECK(amount>0),
        result INTEGER NOT NULL CHECK(result BETWEEN 1 AND 1000)
      ) STRICT;
      COMMIT;
    `);
  } finally { db.close(); }
}

export function openBank(dir) {
  const path=join(dir,'bank.db');
  if(!lstatSync(path).isFile()) throw Error('missing or nonregular bank store');
  const db=new DatabaseSync(path);
  try {
    db.exec('PRAGMA synchronous=FULL; PRAGMA busy_timeout=2000; BEGIN');
    // Read state and receipts in one SQLite snapshot at recovery.
    if(db.prepare('PRAGMA journal_mode').get().journal_mode!=='wal') throw Error('WAL required');
    validateBank(db);
    db.exec('COMMIT');
    return db;
  } catch (err) {
    if(db.isTransaction)db.exec('ROLLBACK');
    db.close();
    throw err;
  }
}

// Fixed positive-transfer fixture: successful amounts consume at most 1000
// units. Commit atomically records the cumulative credit; sorted results must
// describe one complete prefix of the bounded transfer history.
export function validateBank(db) {
  const rows=db.prepare('SELECT * FROM bank LIMIT 2').all();
  if(rows.length!==1)throw Error('missing or ambiguous bank identity');
  const row=rows[0];
  if(row.id!==1 || !Number.isSafeInteger(row.epoch) || row.epoch<1 ||
     !Number.isSafeInteger(row.debit_balance) || row.debit_balance<0 ||
     !Number.isSafeInteger(row.credit_balance) || row.credit_balance<0 ||
     row.debit_balance+row.credit_balance!==1000)throw Error('invalid bank state');
  const receipts=db.prepare('SELECT op,amount,result FROM receipts ORDER BY result LIMIT 1001').all();
  if(receipts.length>1000)throw Error('receipt capacity exceeded');
  let sum=0;
  for(const r of receipts){
    if(!Number.isSafeInteger(r.op)||r.op<1||r.op>0xffffffff||
       !Number.isSafeInteger(r.amount)||r.amount<1||r.amount>1000||
       !Number.isSafeInteger(r.result)||r.result!==sum+r.amount)
      throw Error('invalid receipt prefix');
    sum=r.result;
  }
  if(sum!==row.credit_balance)throw Error('missing effect receipt');
  return row;
}
