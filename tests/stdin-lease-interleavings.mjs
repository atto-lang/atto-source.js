// Deterministic owner-lane interleavings against the actual host implementation.
function require(ok, label) { if (!ok) throw new Error(label); }
function equal(a,b,label) { require(JSON.stringify(a)===JSON.stringify(b),label); }
async function turns() { for(let i=0;i<12;i++) await Promise.resolve(); }
export async function verify(Host) {
  let cases=0;
  for(const aKind of ["read","stream"]) for(const bKind of ["read","stream"])
    for(const cancelBeforeInvoke of [false,true]) for(const successorBeforeCompletion of [false,true])
      for(const sample of ["", "😀", null, "\ud800", "123456789", undefined]) {
        let resolve,reject,calls=0;
        const gate=new Promise((r,j)=>{resolve=r;reject=j;});
        const h=new Host(()=>{calls++;return gate;},8);
        const a=h.claim(aKind).token, old=h.read(a);
        const duplicate=h.read(a);
        if(!cancelBeforeInvoke) { await turns(); require(calls===1,"provider start"); }
        require(h.cancel(a),"cancel old lease");
        equal(await duplicate,{ok:false,code:"READ_BUSY"},"duplicate demand");
        equal(await old,{ok:false,code:"CANCELLED"},"cancel outcome");
        let b,next;
        if(successorBeforeCompletion) { b=h.claim(bKind).token;next=h.read(b); }
        await turns();require(calls===1,"one physical provider");
        equal(await h.read(a),{ok:false,code:"STALE_LEASE"},"stale lease");
        require(!h.cancel(a),"stale cancel");
        if(sample===undefined) reject(new Error("provider"));else resolve(sample);
        await turns();
        if(!successorBeforeCompletion) {
          const staged=typeof sample==="string"&&sample!=="\ud800"&&sample!=="123456789";
          require(h.accounting.stagedRecords===Number(staged),"descriptor staging");
          b=h.claim(bKind).token;next=h.read(b);
        }
        const expected=sample===undefined?{ok:false,code:"SOURCE_FAILURE"}:
          sample==="\ud800"||sample==="123456789"?{ok:false,code:"INVALID_OR_OVERSIZE_RECORD"}:{ok:true,value:sample};
        equal(await next,expected,"successor receives exactly once");
        require(calls===1&&h.accounting.physical===0&&h.accounting.stagedRecords===0,"completion accounting");
        if(!expected.ok||sample===null) {
          const c=h.claim("read").token;equal(await h.read(c),expected,"sticky terminal");
          require(calls===1,"terminal does not restart transport");
        }
        await h.revoke();require(h.accounting.lease===0&&h.accounting.pending===0,"revoked accounting");
        cases++;
      }
  for(const kind of ["read","stream"]) for(const rejectLate of [false,true]) {
    let resolve,reject,calls=0;
    const gate=new Promise((r,j)=>{resolve=r;reject=j;});
    const h=new Host(()=>{calls++;return gate;});
    const a=h.claim(kind).token, old=h.read(a);
    await turns();require(calls===1,"provider started");
    let retired=false;const retirement=h.revoke().then(()=>{retired=true;});
    equal(await old,{ok:false,code:"REVOKED"},"pending revoked");
    await turns();require(!retired&&h.accounting.physical===1,"no early retirement");
    equal(h.claim("read"),{ok:false,code:"REVOKED"},"permanent revoke");
    if(rejectLate)reject(new Error("late"));else resolve("late");
    await retirement;require(retired&&h.accounting.physical===0&&h.accounting.stagedRecords===0,"late completion discarded");
    cases++;
  }
  {
    let calls=0;const h=new Host(()=>{calls++;return "wrong";});
    const a=h.claim("read").token,old=h.read(a);
    const retirement=h.revoke();
    equal(await old,{ok:false,code:"REVOKED"},"preinvoke revoke");
    await retirement;require(calls===0,"revoked before invocation");
    cases++;
  }
  require(cases===101,"complete interleaving census");
  return cases;
}
