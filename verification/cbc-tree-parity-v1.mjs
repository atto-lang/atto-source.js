// Independent bounded JavaScript host oracle. Not production JS guest parity.
import { createHash } from "node:crypto";
const parent=[0,0,0,1,2,4], nodes=[0,3,5];
const cap=[[3,3],[2,2],[3,3],[2,2],[2,3],[3,3]], q=[[2,1],[1,2]];
function charges(slots){
  const used=parent.map(()=>[0,0]);
  for(let o=0;o<slots.length;o++){
    let n=slots[o].node;
    if(n===null)continue;
    for(;;){
      used[n][0]+=q[o][0];used[n][1]+=q[o][1];
      if(n===0)break;n=parent[n];
    }
  }
  return used;
}
function fits(used){return used.every((v,n)=>v.every((x,p)=>Number.isSafeInteger(x)&&x>=0&&x<=cap[n][p]));}
function valid(slots,h){return h!==null&&slots[h.owner].node!==null&&slots[h.owner].gen===h.gen;}
function replace(slots,o,node){
  const gen=slots[o].gen+1;
  if(!Number.isSafeInteger(gen)||(node!==null&&gen===Number.MAX_SAFE_INTEGER))return null;
  const next=slots.map(s=>({...s}));next[o]={node,gen};
  if(!fits(charges(next)))return null;
  slots[o]=next[o];return {owner:o,gen};
}
function reserve(s,o,n){return s[o].node===null?replace(s,o,n):null;}
function transfer(s,h,n){return valid(s,h)&&s[h.owner].node!==n?replace(s,h.owner,n):null;}
function retire(s,h){return valid(s,h)&&replace(s,h.owner,null)!==null;}
function require(v){if(!v)throw Error("accounting invariant");}
const hash=createHash("sha256"),radix=18,histories=radix**4;
let accepted=0,denied=0;
for(let h=0;h<histories;h++){
  const slots=[{node:null,gen:0},{node:null,gen:0}],live=[null,null],old=[null,null];
  let code=h,row=String(h);
  for(let step=0;step<4;step++){
    const a=code%radix;code=Math.floor(code/radix);
    const owner=a%2,op=Math.floor(a/2),before=JSON.stringify(charges(slots));
    let ok=false;
    if(op<3&&live[owner]===null){live[owner]=reserve(slots,owner,nodes[op]);ok=live[owner]!==null;}
    else if(op>=3&&op<6&&live[owner]!==null){
      const next=transfer(slots,live[owner],nodes[op-3]);
      if(next!==null){old[owner]=live[owner];live[owner]=next;ok=true;}
    }else if(op===6&&live[owner]!==null){require(retire(slots,live[owner]));old[owner]=live[owner];live[owner]=null;ok=true;}
    else if(op===7&&old[owner]!==null){require(!retire(slots,old[owner]));}
    else if(op===8&&old[owner]!==null){require(transfer(slots,old[owner],5)===null);}
    const after=charges(slots);
    if(ok)accepted++;else{denied++;require(JSON.stringify(after)===before);}
    row+="\t"+Number(ok)+","+after.flat().join(",");
  }
  for(const h of live)if(h!==null)require(retire(slots,h));
  require(charges(slots).flat().every(x=>x===0));
  hash.update(row+"\n");
}
const digest=hash.digest("hex");
require(accepted===133524&&denied===286380);
require(digest==="15b567505ebbe820d9af35bdb71ec495b41fd3f7c45cf8ed00f1bb846fbca913");
console.log("CBC_TREE_PARITY_PASS histories="+histories+" operations="+histories*4+" accepted="+accepted+" denied="+denied+" sha256="+digest);
