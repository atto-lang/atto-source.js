import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileAttoScalarV1,compileProgramIRV2,compileToProgramIRV2} from '../src/program-v2.mjs';

function auditGuards(g) {
  const domain=[-(1n<<63n),-1n,0n,1n,2n,3n,(1n<<63n)-1n];
  const clock=(now,watermark)=>now>=0n&&now>=watermark;
  const complete=(settled,now,watermark,deadline,token,epoch)=>settled===0n&&clock(now,watermark)&&now<deadline&&token>0n&&token===epoch;
  const specs=[
    ["clock_ok",2,clock],
    ["claim_allowed",5,(settled,now,watermark,deadline,ttl)=>settled===0n&&clock(now,watermark)&&deadline<=now&&ttl>0n],
    ["complete_allowed",6,complete],
    ["renew_allowed",7,(settled,now,watermark,deadline,token,epoch,proposed)=>complete(settled,now,watermark,deadline,token,epoch)&&proposed>deadline]
  ];
  const counts={};
  let digest=0xcbf29ce484222325n;const mask=(1n<<64n)-1n;
  for(const [name,arity,oracle] of specs){
    const args=new Array(arity);let cases=0,admitted=0;
    function visit(i){
      if(i<arity){for(const v of domain){args[i]=v;visit(i+1)}return}
      const expected=oracle(...args)?1n:0n,actual=g[name](...args);
      if(actual!==expected)throw Error(`${name} MISMATCH ${args.join(",")}: ${actual} != ${expected}`);
      cases++;if(actual===1n)admitted++;
      digest=((digest^actual)*0x100000001b3n)&mask;
    }
    visit(0);counts[name]={cases,admitted};
  }
  if(g.main()!==42n)throw Error("canonical main result");
  return {counts,digest:digest.toString(16).padStart(16,"0")};
}

test('compiled queue lease guard exports match independent signed-i64 boundary matrix',async()=>{
  const source=readFileSync(new URL('../contracts/queue-delivery-v1/lease-guards.atto',import.meta.url),'utf8');
  const esm=compileAttoScalarV1(source);
  assert.equal(compileProgramIRV2(JSON.parse(JSON.stringify(compileToProgramIRV2(source)))),esm);
  const g=await import('data:text/javascript;base64,'+Buffer.from(esm).toString('base64'));
  const result=auditGuards(g);
  assert.deepEqual(result,{counts:{clock_ok:{cases:49,admitted:25},claim_allowed:{cases:16807,admitted:540},complete_allowed:{cases:117649,admitted:160},renew_allowed:{cases:823543,admitted:140}},digest:"b22e77007fda9072"});
  console.log("QUEUE_LEASE_I64_BOUNDARY_PASS cases=958048 admitted=865 digest="+result.digest);
});
