import test from 'node:test';
import {SelectableI64Channel as Channel} from '../src/selectable-i64-channel.mjs';

function check(ok,message){if(!ok)throw new Error(message);}
const hostile=()=>({toString(){throw Error('coercion must not run');}});
const revoked=()=>{const p=Proxy.revocable({},{});p.revoke();return p.proxy;};
for(const [name,make] of [['object',hostile],['proxy',revoked]]) {
  for(const mode of ['read','write','close']) {
    test(mode+' notification drain survives '+name,()=>{
      const ch=new Channel(1);
      if(mode==='write')check(ch.tryWrite(7n),'initial write failed');
      const subscribe=mode==='write'?'subscribeWritable':'subscribeReadable';
      let calls=0;
      const bad=ch[subscribe](()=>{throw make();});
      const good=ch[subscribe](sub=>{calls++;check(sub.close(),'good subscription not live');});
      let writer=null;
      if(mode==='close')writer=ch.subscribeWritable(()=>{calls++;});
      if(mode==='read')check(ch.tryWrite(42n),'write failed');
      else if(mode==='write')check(ch.tryRead().value===7n,'read failed');
      else check(ch.close(),'close failed');
      check(calls===(mode==='close'?3:1),'later notification lost');
      check(ch.notificationFailure instanceof Error,'missing diagnostic');
      const failure=ch.notificationFailure;
      check(bad.close(),'bad waiter lost identity');
      check(!good.close(),'good waiter remained live');
      if(writer)check(writer.close(),'writer retirement failed');
      check(ch.pendingReaders===0&&ch.pendingWriters===0,'live waiter leak');
      if(mode==='read')check(ch.tryRead().value===42n,'buffer value lost');
      check(ch.notificationFailure===failure,'first diagnostic replaced');
    });
  }
}
test('ordinary Error identity and subsequent close preserved',()=>{
  const ch=new Channel(1),error=new Error('first');
  const a=ch.subscribeReadable(()=>{throw error;});
  let calls=0;
  const b=ch.subscribeReadable(()=>{calls++;});
  check(ch.tryWrite(1n),'write failed');
  check(calls===1&&ch.notificationFailure===error,'first diagnostic lost');
  check(ch.close(),'close failed');
  check(calls===2&&ch.notificationFailure===error,'close drain failed');
  a.close();b.close();
});
