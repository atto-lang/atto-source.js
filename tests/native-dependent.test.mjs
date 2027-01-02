import assert from 'node:assert/strict';
import test from 'node:test';
import {lowerNativeMain, compileNativeMain, compile, compileUntrusted} from '../src/compiler.mjs';

const grant = Object.freeze({profile:'regular', package:'archive_store',
  symbol:'session_blocking', signature:'archive-session-v1'});
const source = (body, output = 'row') => `import store from "native:archive_store";
pub fnc main(Bytes payload): int {
  const db = store.open_blocking();
  const int row = db.append_blocking(payload);
  ${body}
  return ${output};
}`;
const prepare = 'const NativeHandle<store.Statement> stmt = db.prepare_verify_blocking();';
const verify = 'const int size = stmt.verify_blocking(row, payload);';
const typed = source(prepare + verify, 'size');

test('inferred and typed statements are identical, scoped, and grant-bound', () => {
  const inferred = typed.replace('NativeHandle<store.Statement> ', '');
  const plan = lowerNativeMain(typed, grant);
  assert.deepEqual(lowerNativeMain(inferred, grant), plan);
  assert.ok(Object.isFrozen(plan) && Object.isFrozen(plan.steps) && plan.steps.every(Object.isFrozen));
  for (const compileSource of [compile, compileUntrusted])
    assert.throws(() => { compileSource(typed); });
  for (const change of [{profile:'tenant'}, {symbol:'other'}, {signature:'bytes->i64'}])
    assert.throws(() => lowerNativeMain(typed, {...grant,...change}), /E_NATIVE_DENIED/);
  for (const [body, output] of [
    ['defer db.close();' + prepare + 'defer stmt.close();' + verify, 'size'],
    [prepare + verify + 'stmt.close(); db.close();', 'size'],
    [prepare + 'const int second = db.append_blocking(payload);', 'stmt.verify_blocking(second, payload)'],
    [prepare + 'stmt.close(); const next = db.prepare_verify_blocking();', 'next.verify_blocking(row, payload)']
  ]) assert.doesNotThrow(() => lowerNativeMain(source(body,output),grant),body);
});

test('reject forged, escaping, shadowed and stale statement handles', () => {
  const other = 'const next = db.prepare_verify_blocking();';
  const bad = [
    typed.replace('store.Statement','other.Statement'),
    typed.replace('store.Statement','store.Archive'),
    typed.replace('store.Statement','store.Unknown'),
    typed.replace('db.prepare_verify_blocking()', 'store.prepare_verify_blocking()'),
    typed.replace('db.prepare_verify_blocking()', 'db.prepare_verify_blocking(row)'),
    typed.replace('db.prepare_verify_blocking()', 'db'),
    typed.replace('stmt.verify_blocking(row, payload)', 'stmt.append_blocking(payload)'),
    typed.replace('stmt.verify_blocking(row, payload)', 'stmt.verify_blocking(stmt, payload)'),
    typed.replace('stmt.verify_blocking(row, payload)', 'stmt.verify_blocking(row, stmt)'),
    ...['db','store','payload','row'].map(id => source(prepare.replace(' stmt =',' '+id+' ='))),
    source(prepare, 'stmt'),
    source(prepare + 'const int copy = stmt;'),
    source(prepare + 'const copy = stmt;'),
    source(prepare + 'spawn actor.send(stmt);'),
    source(prepare + 'stmt.close();' + prepare),
    source(prepare + 'stmt.close();' + other + verify),
    source(prepare + 'stmt.close();' + other + 'stmt.close();'),
    source(prepare + 'stmt.close();' + other + 'defer stmt.close();'),
    source(prepare + 'defer stmt.close();' + other),
    source(prepare + 'defer stmt.close(); db.close();'),
    source(prepare + 'db.close(); stmt.close();'),
    source('db.close();' + prepare),
    source('defer db.close();' + prepare + 'stmt.close(); db.close();')
  ];
  for (const program of bad) {
    assert.notEqual(program,typed);
    assert.throws(() => lowerNativeMain(program,grant), /E_NATIVE_/, program);
  }
});

// Independent abstract machine. Each string is the target state for an
// operation in alphabetical order A,C,D,P,R,S,V. '-' is an illegal edge.
// A append, C close parent, D defer parent, P prepare fresh, R release
// statement, S defer statement, V verify via most recently prepared name.
// Any reachable state can return an already copied integer. Remaining owners
// are finalized child first at the scope boundary.
const transitions = {
  open:         ['open','closed','deferred','live','-','-','-'],
  deferred:     ['deferred','-','-','both','-','-','-'],
  closed:       ['-','-','-','-','-','-','-'],
  live:         ['live','-','-','-','open','childDeferred','live'],
  both:         ['both','-','-','-','deferred','bothDeferred','both'],
  childDeferred:['childDeferred','-','-','-','-','-','childDeferred'],
  bothDeferred: ['bothDeferred','-','-','-','-','-','bothDeferred']
};
const ops = 'ACDPRSV';
test('exhaustive two-owner traces through four operations', () => {
  let accepted = 0, rejected = 0;
  function visit(trace, state) {
    let child = 'unbound';
    const body = Array.from(trace, (op,i) => {
      if (op === 'P') child = 'stmt'+i;
      return {
        A:'const int r'+i+' = db.append_blocking(payload);',
        C:'db.close();', D:'defer db.close();',
        P:'const '+child+' = db.prepare_verify_blocking();',
        R:child+'.close();', S:'defer '+child+'.close();',
        V:'const int n'+i+' = '+child+'.verify_blocking(row, payload);'
      }[op];
    }).join('\n');
    const lower = () => lowerNativeMain(source(body),grant);
    if (state === '-') {
      assert.throws(lower,/E_NATIVE_/,trace);
      rejected++;
    } else {
      assert.doesNotThrow(lower,trace);
      accepted++;
    }
    if (trace.length < 4) for (const [i,op] of Array.from(ops).entries())
      visit(trace+op,state === '-' ? '-' : transitions[state][i]);
  }
  visit('','open');
  assert.equal(accepted,135);
  assert.equal(rejected,2666);
});

test('unwind in reverse order, consume each close once and preserve multiple errors',async()=>{
  for (const explicit of [false,true]) {
    for (const failures of [[],['prepare'],['verify'],['statement'],['parent'],
        ['verify','statement','parent'],['prepare','parent'],['statement','parent']]) {
      const events = [];
      const visit = name => {
        events.push(name);
        if (failures.includes(name)) throw Error(name);
      };
      const policy = {...grant,async openSession() {
        visit('open');
        return {
          append:async()=>{ visit('append'); return 42n; },
          async prepare() {
            visit('prepare');
            return {
              async verify(id,bytes) {
                assert.equal(id,42n);
                visit('verify');
                return BigInt(bytes.length);
              },
              close:async()=>visit('statement')
            };
          },
          close:async()=>visit('parent')
        };
      }};
      const body = explicit ? prepare+verify+'stmt.close(); db.close();'
        : 'defer db.close();'+prepare+'defer stmt.close();'+verify;
      const result = compileNativeMain(source(body,'size'),policy).main(Uint8Array.of(9));
      if (!failures.length) assert.equal(await result,1n);
      else await assert.rejects(result,error=>{
        const errors = failures.length > 1 ? error.errors : [error];
        assert.deepEqual(errors.map(e=>e.message),failures);
        return true;
      });
      assert.deepEqual(events,failures.includes('prepare') ? ['open','append','prepare','parent'] :
        ['open','append','prepare','verify','statement','parent']);
    }
  }
});

test('reacquisition selects a fresh child and scalar slots survive finalization',async()=>{
  const events=[];
  let next = 0;
  const program = source(prepare+verify+'stmt.close(); const newer = db.prepare_verify_blocking();'+
    'const int same = newer.verify_blocking(row, payload); newer.close(); db.close();','size');
  const policy = {...grant,openSession:()=>({
    append:()=>41n,
    prepare() {
      const n = ++next;
      return {
        verify(id){ assert.equal(id,41n); events.push('verify'+n); return 3n; },
        close(){ events.push('close'+n); }
      };
    },
    close(){ events.push('parent'); }
  })};
  assert.equal(await compileNativeMain(program,policy).main(new Uint8Array(3)),3n);
  assert.deepEqual(events,['verify1','close1','verify2','close2','parent']);
});
