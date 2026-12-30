import test from 'node:test';
import {SelectContinuationFence as Fence} from '../src/select-continuation-fence.mjs';

function need(ok, reason) { if(!ok) throw new Error(reason); }

test('bounded physical continuation credit, closure and epoch differential', () => {
  let edges=0;
  for(let trace=0;trace<100000;trace++) {
    const f=new Fence({maxTickets:2,generation:1});
    const tickets=[null,null], leases=[null,null];
    const pending=[false,false], running=[false,false];
    let generation=1, closed=false, bits=trace;
    const count=a=>a.filter(Boolean).length;
    function verify() {
      need(f.generation===generation,'epoch mismatch');
      need(f.closed===closed,'closed mismatch');
      need(f.pendingTickets===count(pending),'pending credit mismatch');
      need(f.executing===count(running),'physical credit mismatch');
      need(f.retirementReady===(closed&&count(running)===0),'retirement mismatch');
      need(f.pendingTickets+f.executing<=2,'capacity violated');
      for(let i=0;i<2;i++) {
        if(tickets[i]) need(tickets[i].active===pending[i],'ticket identity mismatch');
        if(leases[i]) need(leases[i].active===running[i],'lease identity mismatch');
      }
    }
    for(let step=0;step<5;step++) {
      const op=bits%10; bits=Math.floor(bits/10);
      const i=op%2;
      if(op<2) {
        // Keep all live identities observable; no overwriting live handles.
        if(!pending[i]&&!running[i]) {
          const admit=!closed&&count(pending)+count(running)<2;
          const old=tickets[i];
          let issued=null, threw=false;
          try { issued=f.register(generation); } catch { threw=true; }
          need(admit ? !threw&&issued!==null : threw,'registration result mismatch');
          if(admit) {
            tickets[i]=issued;pending[i]=true;
            if(old) {
              need(!old.active&&!old.close(),'old ticket revived');
              need(f.tryClaim(old)===null,'old ticket claimed replacement');
            }
          }
        }
      } else if(op<4) {
        if(tickets[i]&&!running[i]) {
          const claim=f.tryClaim(tickets[i]);
          need((claim!==null)===pending[i],'claim result mismatch');
          if(claim) {
            need(claim.generation===generation,'lease epoch mismatch');
            pending[i]=false;running[i]=true;leases[i]=claim;
          }
        }
      } else if(op<6) {
        if(leases[i]) {
          need(leases[i].close()===running[i],'physical release mismatch');
          running[i]=false;
        }
      } else if(op<8) {
        if(tickets[i]) {
          need(tickets[i].close()===pending[i],'logical revoke mismatch');
          pending[i]=false;
        }
      } else if(op===8) {
        const advance=!closed&&count(running)===0;
        need(f.advance(generation)===advance,'epoch advance mismatch');
        if(advance) { generation++;pending.fill(false); }
      } else {
        need(f.close()===!closed,'close result mismatch');
        closed=true;pending.fill(false);
      }
      need(!f.advance(generation-1),'stale advance accepted');
      verify();edges++;
    }
    f.close();closed=true;pending.fill(false);
    verify();
    for(let i=0;i<2;i++) if(leases[i]) {
      need(leases[i].close()===running[i],'final release mismatch');
      running[i]=false;
    }
    verify();need(f.retirementReady,'physical debt survived final release');
  }
  need(edges===500000,'coverage mismatch');
  console.log('SELECT_PHYSICAL_ORACLE_PASS traces=100000 transitions='+edges);
});

test('async continuation retains credit until callback exits, even on rejection',async()=>{
  const f=new Fence({maxTickets:1});
  let release;
  const gate=new Promise(r=>{release=r;});
  const ticket=f.register();
  const failure=new Error('continuation failed');
  const task=f.tryInvoke(ticket,async()=>{await gate;throw failure;});
  need(f.executing===1&&!ticket.active,'claim not held');
  need(!f.advance(1),'advanced during physical execution');
  let admitted=false;
  try { f.register();admitted=true; } catch {}
  need(!admitted,'physical capacity bypass');
  need(f.close()&&!f.retirementReady,'early retirement');
  release();
  let observed=null;
  try { await task; } catch(e) { observed=e; }
  need(observed===failure,'callback error identity changed');
  need(f.executing===0&&f.retirementReady,'finally did not release debt');
  need(!await f.tryInvoke(ticket,()=>{throw Error('stale callback ran');}),'stale callback admitted');
});

test('external physical credit shares quota with claims and fences generation',()=>{
  for(let round=0;round<4096;round++){
    const fence=new Fence({generation:7,maxTickets:2});
    need(fence.tryRetainExternal(6)===null,'stale external admission');
    const ticket=fence.register(7), external=fence.tryRetainExternal(7);
    need(external!==null&&external.active&&external.generation===7,'external admission');
    need(fence.pendingTickets===1&&fence.executing===1,'combined quota');
    need(fence.tryRetainExternal(7)===null,'over capacity');
    const claimed=fence.tryClaim(ticket);
    need(claimed!==null&&fence.executing===2&&fence.pendingTickets===0,'claim preserves quota');
    need(!fence.advance(7),'generation cannot advance during physical I/O');
    need(claimed.close()&&!claimed.close(),'claim release exactly once');
    if(round%2===0){
      need(fence.close()&&!fence.retirementReady,'STOP retains external debt');
      need(fence.tryRetainExternal(7)===null,'closed external admission');
      need(external.close()&&!external.close()&&fence.retirementReady,'physical STOP retirement');
    }else{
      need(external.close()&&!external.close(),'external release exactly once');
      need(fence.advance(7)&&fence.generation===8,'advance after quiescence');
      need(fence.tryRetainExternal(7)===null,'stale generation after rollover');
      need(fence.tryClaim(ticket)===null,'old ticket cannot revive');
      need(fence.close()&&fence.retirementReady,'final retirement');
    }
  }
  console.log('JS_EXTERNAL_CREDIT_PASS rounds=4096');
});
