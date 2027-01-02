// Four-node logical reference; callbacks are trusted synchronous functions.
// No physical resource reclamation or production compiler authority.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
function build(mask,live,callbacks){
  const edge=(u,v)=>((mask>>>(4*u+v))&1)!==0;
  const actions=callbacks.slice();
  let left=live,phase='ready';const order=[];
  for(let u=0;u<4;u++)if(live&(1<<u)){
    if(typeof actions[u]!=='function')phase='rejected';
    for(let v=0;v<4;v++)if(edge(u,v)&&!(live&(1<<v)))phase='rejected';
  }
  if(!Number.isInteger(live)||live<0||live>15||!Number.isInteger(mask)||mask<0||mask>65535)phase='rejected';
  while(left&&phase==='ready'){
    let chosen=-1;
    for(let u=3;u>=0;u--)if(left&(1<<u)){
      let blocked=false;for(let v=0;v<4;v++)if((left&(1<<v))&&edge(v,u))blocked=true;
      if(!blocked){chosen=u;break;}
    }
    if(chosen<0){phase='rejected';break;}
    order.push(chosen);left^=1<<chosen;
  }
  left=live;
  return Object.freeze({remaining:()=>left,run(){
    if(phase==='rejected')return 'rejected';
    if(phase==='running')return 'busy';
    if(phase==='done')return 'already_completed';
    phase='running';
    for(const u of order){actions[u]();left^=1<<u;}
    phase='done';return 'completed';
  }});
}
let cases=0,accepted=0,calls=0,reentry=0,chunk='';const hash=createHash('sha256');
for(let mask=0;mask<65536;mask++)for(let live=0;live<16;live++){
  let exec,physical=live,observed='';
  const actions=Array.from({length:4},(_,u)=>()=>{
    assert.ok(physical&(1<<u));assert.ok(exec.remaining()&(1<<u));
    const needs=(mask>>>(4*u))&15;assert.equal(needs&~physical,0);
    assert.equal(exec.run(),'busy');reentry++;calls++;observed+=u;physical^=1<<u;
  });
  exec=build(mask,live,actions);actions.fill(()=>assert.fail('input mutation'));
  const result=exec.run();cases++;
  if(result==='completed'){
    accepted++;assert.equal(physical,0);assert.equal(exec.remaining(),0);assert.equal(exec.run(),'already_completed');
  }else{assert.equal(result,'rejected');assert.equal(physical,live);assert.equal(observed,'');assert.equal(exec.remaining(),live);assert.equal(exec.run(),'rejected');}
  chunk+=`${mask}\t${live}\t${result==='completed'?observed:'REJECT'}\n`;
  if(chunk.length>=65536){hash.update(chunk);process.stdout.write(chunk);chunk='';}
}
hash.update(chunk);process.stdout.write(chunk);
const never=()=>assert.fail('unexpected callback');
const missing=build(0,9,[null,null,null,never]);assert.equal(missing.run(),'rejected');assert.equal(missing.remaining(),9);
assert.equal(build(0,16,[never,never,never,never]).run(),'rejected');
const empty=build(0,0,[]);assert.equal(empty.run(),'completed');assert.equal(empty.run(),'already_completed');
assert.deepEqual([cases,accepted,calls,reentry],[1048576,88671,32572,32572]);
assert.equal(hash.digest('hex'),'c50b705c144533ee27088c2d0422aecaab64cf90f364d924528a28f8afee6e32');
console.error('CBC_JS_DROP_EXEC_PASS cases=1048576 accepted=88671 callbacks=32572 reentries=32572 controls=3');
