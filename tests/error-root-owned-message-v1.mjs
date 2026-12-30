import { OwnedErrorArena } from '../runtime/error-root-arena-v1.mjs';
function verifyOwnedMessages(OwnedErrorArena) {
  let checks=0,cycles=0,invalid=0;
  const check=(ok,why)=>{checks++;if(!ok)throw Error(why);};
  const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
  const deny=(fn,code)=>{let error=null;try{fn();}catch(e){error=e.message;}check(error===code,`expected ${code}, got ${error}`);invalid++;};
  const corpus=[[],[0],[0x41],[0x7f],[0xc2,0x80],[0xdf,0xbf],[0xe0,0xa0,0x80],[0xed,0x9f,0xbf],[0xee,0x80,0x80],[0xf0,0x90,0x80,0x80],[0xf4,0x8f,0xbf,0xbf],[0x61,0,0x62],[0xc3,0xa9,0xf0,0x9f,0x99,0x82]];
  const malformed=[[0x80],[0xc0,0x80],[0xc1,0xbf],[0xc2],[0xc2,0x7f],[0xe0,0x9f,0xbf],[0xed,0xa0,0x80],[0xe1,0x80],[0xf0,0x8f,0xbf,0xbf],[0xf4,0x90,0x80,0x80],[0xf5,0x80,0x80,0x80],[0xff],[0xe2,0x82,0x41]];
  const a=new OwnedErrorArena(2,5,6);
  for(let i=0;i<10000;i++){
    const expected=corpus[i%corpus.length],input=new Uint8Array(expected);
    const owner=a.allocate(0,input);input.fill(0);
    check(same(a.message(owner),expected),"input copy");
    const view=a.message(owner);view.fill(0);check(same(a.message(owner),expected),"output copy");
    const sibling=a.allocate(1,new Uint8Array([1,2,3,4,5,6]));
    const pending=a.pin(owner,2),witness=a.pin(owner,3);
    deny(()=>a.settleExit(pending,4,owner,owner),"DuplicateRoot");
    deny(()=>a.allocate(4,new Uint8Array(7)),"MessageTooLong");
    deny(()=>a.allocate(4,new Uint8Array(malformed[i%malformed.length])),"InvalidUtf8");
    check(same(a.message(owner),expected)&&a.liveCells()===2,"atomic rejection");
    const result=a.settleExit(pending,4,owner,sibling);
    check(same(a.message(result),expected)&&a.sameIdentity(result,witness),"outgoing identity and bytes");
    deny(()=>a.message(owner),"Stale");deny(()=>a.message(sibling),"Stale");
    a.release(witness);check(same(a.message(result),expected),"last pin owns bytes");
    a.release(result);check(a.liveCells()===0,"reclaimed");
    const fresh=a.allocate(0,new Uint8Array([0x7a]));
    check(same(a.message(fresh),[0x7a]),"short reuse");deny(()=>a.message(result),"Stale");
    a.release(fresh);cycles++;
  }
  for(const bytes of malformed)deny(()=>a.allocate(0,new Uint8Array(bytes)),"InvalidUtf8");
  deny(()=>a.allocate(0,7n),"Message");check(a.liveCells()===0,"rejected inputs do not allocate");
  return {checks,cycles,invalid};
}
console.log(JSON.stringify(verifyOwnedMessages(OwnedErrorArena)));
