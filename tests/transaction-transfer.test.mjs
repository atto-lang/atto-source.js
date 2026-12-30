import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {compileTransactionTransferV1 as compile} from '../src/transaction-transfer-v1.mjs';

const source = readFileSync(new URL('./fixtures/coordination/transfer.atto',import.meta.url),'utf8');
test('transfer enforces the affine guard grammar', () => {
  assert.equal(compile(source.replaceAll('guard','guard2')),compile(source));
  for (const [from,to] of [
    ['suspends ', ''], ['LockGuard','int'], ['await lock','lock'],
    ['(guard,','(guard2,'], ['(guard,','(amount,'], ['(guard,','(copy! guard,'],
    ['return await','let x = guard; return await'], ['return await','send(guard); return await'],
    ['return await','await pause(); return await'], ['return await','return guard; return await'],
    ['return await','await transaction.transfer(guard, amount); return await'],
    ['guard =','amount ='], ['amount);','guard);'], ['std.distributed','pkg std.distributed']
  ]) assert.throws(() => compile(source.replace(from,to)),{code:'E_TRANSACTION_GUARD'},to);
});
test('compiled transfer rejects pre-dispatch cancellation and invalid amounts', async t => {
  const dir=mkdtempSync(join(tmpdir(),'atto-transfer-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'transfer.mjs');
  writeFileSync(path,compile(source));
  const {transfer}=await import(pathToFileURL(path));
  const calls=[];
  const provider={transfer(r,n){calls.push([r,n]);return n===4n ? 0n : 11n;}};
  await assert.rejects(transfer(provider,1,1n,AbortSignal.abort()),{name:'AbortError'});
  for(const n of [0n,-3n,2,1n<<63n]) await assert.rejects(transfer(provider,1,n),RangeError);
  assert.equal(await transfer(provider,1,2n),11n);
  await assert.rejects(transfer(provider,2,4n),{code:'E_COORDINATION_OUTCOME_UNKNOWN'});
  assert.deepEqual(calls,[[1,2n],[2,4n]]);
});
