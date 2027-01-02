import assert from 'node:assert/strict';
import test from 'node:test';
import {compile,compileUntrusted,compileNativeMain,lowerNativeMain} from '../src/compiler.mjs';
import {compileNativeNodeMain} from '../src/native-host.node.mjs';

const source = `import store from "native:archive_store";
pub fnc main(Bytes payload): int {
  const NativeHandle<store.Archive> db = store.open_blocking();
  defer db.close();
  const int row = db.append_blocking(payload);
  return db.verify_blocking(row, payload);
}`;
const grant = {profile:'regular',package:'archive_store',symbol:'session_blocking',
  signature:'archive-session-v1'};

test('only an explicit archive session policy may lower an owned handle',()=>{
  const plan = lowerNativeMain(source,grant);
  assert.deepEqual(plan.steps.map(s=>s.op),['append_blocking','verify_blocking']);
  assert(Object.isFrozen(plan) && Object.isFrozen(plan.steps) && plan.steps.every(Object.isFrozen));
  for (const f of [compile,compileUntrusted]) assert.throws(()=>f(source));
  for (const delta of [{profile:'tenant'},{signature:'bytes->i64'},{symbol:'other'},{package:'other'}])
    assert.throws(()=>compileNativeMain(source,{...grant,...delta}),/E_NATIVE_DENIED/);
  assert.throws(()=>compileNativeNodeMain(source,{profile:'tenant'}),/E_NATIVE_DENIED/);
});

test('reject escape, copy, forged owner, wrong receivers, stale uses and double close',()=>{
  const plain = source.replace('defer db.close();','');
  for (const [from,to,code] of [
    ['return db.verify_blocking(row, payload);','return db;','ESCAPE'],
    ['const int row','const int copy = db; const int row','ESCAPE'],
    ['const int row','spawn actor.send(db); const int row','ESCAPE'],
    ['store.Archive','other.Archive','TYPE'],
    ['store.open_blocking()','42','SOURCE'],
    ['db.append_blocking','payload.append_blocking','OPERAND'],
    ['db.append_blocking(payload)','db.append_blocking(db)','OPERAND'],
    ['db.append_blocking','db.unknown','METHOD'],
    ['const int row','db.close(); const int row','USE_AFTER_CLOSE'],
    ['const int row','db.close(); db.close(); const int row','DOUBLE_CLOSE'],
    ['const int row','defer db.close(); db.close(); const int row','DOUBLE_CLOSE'],
    ['const int row','const int db','NAME'],
    ['const int row','const int row = row; const int extra','OPERAND'],
    ['verify_blocking(row','verify_blocking(db','OPERAND']
  ]) {
    const bad = plain.replace(from,to);
    assert.notEqual(bad,plain);
    assert.throws(()=>lowerNativeMain(bad,grant),new RegExp('E_NATIVE_(HANDLE_)?'+code));
  }
  const repeated = 'const int row = db.append_blocking(payload);';
  assert.throws(()=>lowerNativeMain(plain.replace(repeated,Array.from({length:65},(_,i)=>
    repeated.replace('row','r'+i)).join(' ')),grant),/E_NATIVE_HANDLE_LIMIT/);
});

test('acquire once, borrow the snapshot in order, close once on every owned exit',async()=>{
  for (const failure of ['none','open','append','verify','result','close','both','revoked']) {
    const events = [];
    const policy = {...grant, async openSession() {
      events.push('open');
      if (failure==='open') throw Error('open');
      return {
        async append(bytes) {
          events.push('append');
          assert.equal(bytes[0],255);
          if (failure==='append' || failure==='both') throw Error('append');
          if (failure==='revoked') policy.profile='tenant';
          return failure==='result' ? -1n : 123n;
        },
        async verify(id,bytes) {
          events.push('verify');
          assert.equal(id,123n);
          assert.equal(bytes[0],255);
          if (failure==='verify') throw Error('verify');
          return 2n;
        },
        async close() {
          events.push('close');
          if (failure==='close' || failure==='both') throw Error('close');
        }
      };
    }};
    const program = compileNativeMain(source,policy);
    await assert.rejects(program.main(new Uint8Array(1048577)),/E_NATIVE_BYTES/);
    assert.deepEqual(events,[]);
    const bytes = Uint8Array.of(255,0);
    const result = program.main(bytes);
    bytes.fill(0);
    if (failure==='none') assert.equal(await result,2n);
    else await assert.rejects(result,({result:/E_NATIVE_RESULT/,revoked:/DENIED/,both:/CLEANUP/})[failure] ?? new RegExp(failure));
    assert.deepEqual(events,failure==='open'?['open']:
      ['append','result','both','revoked'].includes(failure)?['open','append','close']:
      ['open','append','verify','close']);
  }
});

test('implicit and explicit scope endings return only a copied integer',async()=>{
  for (const close of ['','db.close();']) {
    let closed = 0;
    const f = compileNativeMain(source.replace('defer db.close();','')
      .replace('return db.verify_blocking(row, payload);',close+' return row;'),
      {...grant,openSession:()=>({append:()=>9n,close:()=>{closed++;}})});
    assert.equal(await f.main(new Uint8Array()),9n);
    assert.equal(closed,1);
  }
});

test('inferred and explicit handles obey the same bounded lifetime rules',()=>{
  const inferred = source.replace('NativeHandle<store.Archive> ','');
  assert.deepEqual(lowerNativeMain(inferred,grant),lowerNativeMain(source,grant));
  // Independent oracle: a finalizer occurs at most once, all borrows
  // precede explicit close, and no copy of the owner is legal.
  const prefix = inferred.slice(0,inferred.indexOf('defer'));
  let count = 0;
  function check(trace) {
    const body = trace.map((op,i)=>({
      B:'const int v'+i+' = db.append_blocking(payload);',
      C:'db.close();', D:'defer db.close();', X:'const int v'+i+' = db;'
    })[op]).join('\n');
    const program = prefix+'const int row = db.append_blocking(payload);'+body+'return row; }';
    const valid = trace.filter(op=>op==='D'||op==='C').length <= 1 &&
      !trace.includes('X') && !/C.*B/.test(trace.join(''));
    if (valid) assert.doesNotThrow(()=>lowerNativeMain(program,grant));
    else assert.throws(()=>lowerNativeMain(program,grant),/E_NATIVE_/);
    count++;
    if (trace.length < 4) for (const op of 'BCDX') check([...trace,op]);
  }
  check([]);
  assert.equal(count,341);
});
