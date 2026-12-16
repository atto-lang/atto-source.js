import test from 'node:test';
import {SelectableI64Future as Current} from '../src/selectable-i64-future.mjs';
import {SelectableFutureI64 as Legacy} from '../src/selectable-future-i64.mjs';

function check(ok,message){if(!ok)throw new Error(message);}
const hostile=()=>({toString(){throw Error('coercion must not run');}});
const revoked=()=>{const p=Proxy.revocable({},{});p.revoke();return p.proxy;};
for(const [profile,Future] of [['current',Current],['legacy',Legacy]]) {
  for(const [label,make] of [['object',hostile],['proxy',revoked]]) {
    for(const terminal of ['resolve','cancel']) {
      test(profile+' '+terminal+' drains after '+label,()=>{
        const f=new Future();
        let calls=0;
        const cell=profile==='current'?f.createResultCell():{};
        const bad=f.subscribeReady(()=>{throw make();});
        const good=f.subscribeReady(sub=>{
          calls++;check(f.tryCommit(sub,cell),'ready commit failed');
        });
        check(terminal==='resolve'?f.resolve(42n):f.cancel(),'settlement failed');
        check(calls===1,'later notification lost');
        check((profile==='current'?cell.status:cell.kind)===(terminal==='resolve'?'value':'cancelled'),'wrong outcome');
        check(cell.value===(terminal==='resolve'?42n:0n),'wrong value');
        check(f.notificationFailure instanceof Error,'diagnostic lost');
        check(!f.resolve(99n),'settled twice');
        check(bad.close(),'bad waiter identity lost');
        check(!good.close(),'good waiter remained live');
        check(f.pendingWaiters===0,'waiter leak');
      });
    }
  }
  test(profile+' preserves ordinary Error identity',()=>{
    const f=new Future(),error=new Error('first');let calls=0;
    const a=f.subscribeReady(()=>{throw error;});
    const b=f.subscribeReady(()=>{calls++;});
    check(f.resolve(0n),'settlement failed');
    check(calls===1&&f.notificationFailure===error,'first diagnostic lost');
    a.close();b.close();
  });
}
for(const [label,make] of [['object',hostile],['proxy',revoked]]) {
  test('current explicit failure admits '+label+' without throwing',()=>{
    const f=new Current(),cell=f.createResultCell();
    const sub=f.subscribeReady(s=>check(f.tryCommit(s,cell),'commit failed'));
    check(f.fail(make()),'failure settlement failed');
    check(cell.status==='failed'&&cell.error instanceof Error,'failed receipt lost');
    check(!sub.close()&&f.pendingWaiters===0,'subscription leak');
  });
}
