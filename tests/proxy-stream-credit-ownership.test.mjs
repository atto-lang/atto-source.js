import assert from 'node:assert/strict';
import test from 'node:test';
import {ProxyStreamCreditLedgerV1 as Ledger} from '../src/proxy-stream-credit-ledger-v1.mjs';

test('early cumulative ACK cannot lend the same physical bytes to another stream',()=>{
  for (const budget of [3n,17n,(1n<<63n)-1n]) {
    const ledger=new Ledger(2,budget);
    const a=ledger.open(0,1n,budget), b=ledger.open(1,1n,budget);
    const first=ledger.admitSend(a,budget-1n);
    const last=ledger.admitSend(a,1n);
    assert.ok(first && last);
    assert.ok(ledger.ack(a,budget));
    assert.ok(ledger.ack(a,budget));
    assert.equal(ledger.outstanding,0n);
    assert.equal(ledger.physicalBytes,budget);
    assert.equal(ledger.admitSend(b,1n),null);
    assert.equal(ledger.finishFramedSend(first,0n,true),false);
    assert.equal(ledger.settlePhysical(first),false);
    assert.ok(ledger.finishFramedSend(last,1n,true));
    assert.equal(ledger.finishFramedSend(last,1n,true),false);
    assert.equal(ledger.admitSend(b,2n),null);
    const peer=ledger.admitSend(b,1n);
    assert.ok(peer);
    assert.equal(ledger.physicalBytes,budget);
    assert.ok(ledger.beginClose(a));
    assert.equal(ledger.retireAfterDisposal(a),false);
    assert.ok(ledger.finishFramedSend(first,budget-1n,true));
    assert.ok(ledger.retireAfterDisposal(a));
    const next=ledger.open(0,1n,budget);
    assert.ok(next && next!==a);
    assert.equal(ledger.ack(a,budget),false);
    assert.equal(ledger.finishFramedSend(first,0n,false),false);
    assert.equal(ledger.isPoisoned,false);
    assert.equal(ledger.physicalBytes,1n);
    assert.equal(ledger.outstanding,1n);
    assert.ok(ledger.finishFramedSend(peer,0n,false));
    assert.equal(ledger.admitSend(next,1n),null);
    assert.equal(ledger.outstanding,1n);
    assert.equal(ledger.physicalBytes,0n);
    assert.ok(ledger.retireAfterDisposal(b));
    assert.ok(ledger.retireAfterDisposal(next));
    assert.equal(ledger.outstanding,0n);
  }
});
