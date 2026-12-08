// Host-only serialized admission/failed-start profile; no OS handles are operated here.
const MAX=256, LIMIT=9007199254740991n, UMAX=(1n<<64n)-1n;
export function createJointAdmission(){
 let owner=0n, ownerHigh=0n, high=0n, next=0n, phase=0, capacity=0, grants=0;
 const records=new Map();
 const u64=x=>typeof x==='bigint'&&x>=0n&&x<=UMAX;
 function open(o,c,m){if(!u64(o)||o===0n||!Number.isInteger(c)||c<1||c>MAX||!Number.isInteger(m)||m<0||m>31)return -1;if(owner||o<=ownerHigh)return 0;owner=ownerHigh=o;next=0n;phase=0;capacity=c;grants=m;return 1;}
 function begin(o,cap,fd){if(!u64(o)||o===0n||!Number.isInteger(cap)||cap<0||cap>=5||!Number.isInteger(fd)||fd<0||fd>2147483647)return [-1,777n,888n];
  if(o!==owner||phase!==0||!(grants&(1<<cap))||records.size>=capacity||records.size>=MAX||next>=LIMIT||high===UMAX)return [0,777n,888n];
  for(const r of records.values())if(r.fd===fd)return [0,777n,888n];
  const t=next++,e=++high;records.set(e,{owner:o,t,fd});return [1,t,e];}
 function failClosed(o,t,e){const r=records.get(e);if(o!==owner||!r||r.owner!==o||r.t!==t)return 0;records.delete(e);return 1;}
 function transition(o,p){if(!Number.isInteger(p)||p<0||p>3)return -1;if(o===0n||o!==owner||(phase===3&&p!==3))return 0;phase=p;return 1;}
 function release(o){if(o===0n||o!==owner||phase!==3||records.size)return 0;owner=0n;return 1;}
 function snapshot(){return [BigInt(records.size),BigInt(records.size),next,high];}
 return Object.freeze({open,begin,failClosed,transition,release,snapshot});
}
