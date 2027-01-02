// Independent small-domain oracle using recursive enumeration of legal orders.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
function plan(mask,live){
  const edge=(u,v)=>((mask >>> (4*u+v))&1)!==0;
  for(let u=0;u<4;u++)if(live&(1<<u))for(let v=0;v<4;v++)if(edge(u,v)&&!(live&(1<<v)))return null;
  function search(left){
    if(!left)return '';
    for(let u=3;u>=0;u--)if(left&(1<<u)){
      let allowed=true;
      for(let v=0;v<4;v++)if((left&(1<<v))&&edge(v,u)){allowed=false;break;}
      if(allowed){const suffix=search(left^(1<<u));if(suffix!==null)return String(u)+suffix;}
    }
    return null;
  }
  return search(live);
}
const hash=createHash('sha256');let accepted=0,drops=0,cases=0;let chunk='';
for(let mask=0;mask<65536;mask++)for(let live=0;live<16;live++){
  const p=plan(mask,live);if(p!==null){accepted++;drops+=p.length;}
  chunk+=`${mask}\t${live}\t${p??'REJECT'}\n`;cases++;
  if(chunk.length>=65536){hash.update(chunk);if(process.argv.includes('--trace'))process.stdout.write(chunk);chunk='';}
}
hash.update(chunk);if(process.argv.includes('--trace'))process.stdout.write(chunk);
const digest=hash.digest('hex');
assert.deepEqual([cases,accepted,drops],[1048576,88671,32572]);
assert.equal(digest,'c50b705c144533ee27088c2d0422aecaab64cf90f364d924528a28f8afee6e32');
console.error(`CBC_JS_DROP_ORDER_PASS cases=${cases} accepted=${accepted} drops=${drops} sha256=${digest}`);
