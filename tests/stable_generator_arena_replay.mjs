// Standalone JS host reference, not compiler-generated guest or production allocator.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
class Arena {
  constructor(limit,cap,id) {
    assert(Number.isInteger(limit)&&limit>=8&&limit<=1048576&&limit%8===0);
    assert(Number.isInteger(cap)&&cap>=0&&cap<=18724);
    this.id=id; this.limit=limit; this.cap=cap; this.tail=8; this.g=0;
    this.live=0; this.requested=0; this.mask=0; this.first=-1; this.last=-1; this.empty=cap;
    this.n=new Int32Array(cap); this.off=new Int32Array(cap); this.req=new Int32Array(cap);
    this.gen=new Uint32Array(cap); this.p=new Int32Array(cap).fill(-1); this.q=new Int32Array(cap).fill(-1);
    this.fp=new Int32Array(cap).fill(-1); this.fq=new Int32Array(cap).fill(-1);
    this.indexed=new Uint8Array(cap); this.head=new Int32Array(17).fill(-1);
    this.vac=new Int32Array(cap); for(let i=0;i<cap;i++)this.vac[i]=cap-i-1;
    this.bytes=new Uint8Array(limit); this.view=new DataView(this.bytes.buffer);
  }
  cls(n){assert(n>=56&&n<=184&&n%8===0);return (n-56)/8;}
  insert(i){assert(this.n[i]&&!this.req[i]&&!this.indexed[i]);const k=this.cls(this.n[i]);const h=this.head[k];this.fp[i]=-1;this.fq[i]=h;if(h>=0)this.fp[h]=i;this.head[k]=i;this.indexed[i]=1;this.mask|=1<<k;}
  remove(i){assert(this.indexed[i]);const k=this.cls(this.n[i]),p=this.fp[i],q=this.fq[i];if(p>=0)this.fq[p]=q;else this.head[k]=q;if(q>=0)this.fp[q]=p;this.fp[i]=this.fq[i]=-1;this.indexed[i]=0;if(this.head[k]<0)this.mask&=~(1<<k);}
  link(p,off,n){assert(this.empty>0);const i=this.vac[--this.empty];assert(!this.n[i]);this.off[i]=off;this.n[i]=n;this.p[i]=p;const q=p<0?this.first:this.q[p];this.q[i]=q;if(p>=0)this.q[p]=i;else this.first=i;if(q>=0)this.p[q]=i;else this.last=i;return i;}
  unlink(i){assert(this.n[i]&&!this.req[i]&&!this.indexed[i]);const p=this.p[i],q=this.q[i];if(p>=0)this.q[p]=q;else this.first=q;if(q>=0)this.p[q]=p;else this.last=p;this.n[i]=this.off[i]=this.gen[i]=0;this.p[i]=this.q[i]=-1;this.vac[this.empty++]=i;}
  merge(l,r){assert(this.q[l]===r&&!this.req[l]&&!this.req[r]&&!this.indexed[l]&&!this.indexed[r]);this.n[l]+=this.n[r];assert(this.n[l]<=184);this.unlink(r);}
  resolve(r){return r&&r.arena===this.id&&Number.isInteger(r.i)&&r.i>=0&&r.i<this.cap&&r.g!==0&&this.req[r.i]&&this.gen[r.i]===r.g?r.i:-1;}
  alloc(c){if(!Number.isInteger(c)||c<0||c>16||this.g===0xffffffff)return null;const n=56+8*c;const eligible=this.mask&(-1<<c);let i;if(eligible){i=this.head[31-Math.clz32(eligible&-eligible)];this.remove(i);}else{if(!this.empty||n>this.limit-this.tail)return null;i=this.link(this.last,this.tail,n);this.tail+=n;}
    const rem=this.n[i]-n;if(rem>=56&&this.empty){this.n[i]=n;const r=this.link(i,this.off[i]+n,rem),q=this.q[r];if(q>=0&&!this.req[q]&&this.n[q]+rem<=184){this.remove(q);this.merge(r,q);}this.insert(r);}this.req[i]=n;this.gen[i]=++this.g;this.live+=this.n[i];this.requested+=n;return {arena:this.id,i,g:this.g};}
  close(r){let i=this.resolve(r);if(i<0)return false;this.bytes.fill(0,this.off[i],this.off[i]+this.n[i]);this.live-=this.n[i];this.requested-=this.req[i];this.req[i]=this.gen[i]=0;const p=this.p[i];if(p>=0&&!this.req[p]&&this.n[p]+this.n[i]<=184){this.remove(p);this.merge(p,i);i=p;}const q=this.q[i];if(q>=0&&!this.req[q]&&this.n[i]+this.n[q]<=184){this.remove(q);this.merge(i,q);}this.insert(i);return true;}
  address(r,s){const i=this.resolve(r);return i>=0&&Number.isInteger(s)&&s>=0&&s<(this.req[i]-56)/8?this.off[i]+56+8*s:-1;}
  read(r,s){const p=this.address(r,s);return p<0?null:this.view.getBigUint64(p,true);}
  write(r,s,v){const p=this.address(r,s);if(p<0)return false;this.view.setBigUint64(p,v,true);return true;}
  trim(){const i=this.last;if(i<0||this.req[i])return 0;const n=this.n[i];this.tail=this.off[i];this.remove(i);this.unlink(i);return n;}
  usage(){return [this.requested,this.live,this.tail-8-this.live,this.tail-8];}
  audit(){const pseen=new Set(),fseen=new Set(),vseen=new Set(),gens=new Set();let p=-1,off=8,live=0,req=0,mask=0;for(let i=this.first;i>=0;i=this.q[i]){assert(i<this.cap&&!pseen.has(i));pseen.add(i);assert(this.p[i]===p&&this.off[i]===off&&off+this.n[i]<=this.tail);this.cls(this.n[i]);if(this.req[i]){assert(this.req[i]<=this.n[i]&&this.gen[i]>0&&this.gen[i]<=this.g&&!gens.has(this.gen[i])&&!this.indexed[i]);gens.add(this.gen[i]);this.cls(this.req[i]);req+=this.req[i];live+=this.n[i];}else{assert(this.indexed[i]&&!this.gen[i]);if(p>=0&&!this.req[p])assert(this.n[p]+this.n[i]>184);for(let j=off;j<off+this.n[i];j++)assert(this.bytes[j]===0);}off+=this.n[i];p=i;}assert(p===this.last&&off===this.tail&&this.tail<=this.limit&&live===this.live&&req===this.requested);
    for(let k=0;k<17;k++){p=-1;if(this.head[k]>=0)mask|=1<<k;for(let i=this.head[k];i>=0;i=this.fq[i]){assert(i<this.cap&&!fseen.has(i)&&this.indexed[i]&&!this.req[i]&&this.cls(this.n[i])===k&&this.fp[i]===p);fseen.add(i);p=i;}}assert(mask===this.mask);for(let j=0;j<this.empty;j++){const i=this.vac[j];assert(i>=0&&i<this.cap&&!vseen.has(i));vseen.add(i);}for(let i=0;i<this.cap;i++){assert(Number(pseen.has(i))+Number(vseen.has(i))===1);assert(pseen.has(i)===Boolean(this.n[i])&&fseen.has(i)===Boolean(this.indexed[i]));}}
}
const foreign=new Arena(64,1,1), f=foreign.alloc(0);let a=null, receipts=[],profiles=0,operations=0;
for(const line of readFileSync(process.argv[2],'utf8').split('\n')){if(!line||line.startsWith('#'))continue;const w=line.split(' '),op=w[0];if(op==='arena'){if(a)assert.deepEqual(a.usage(),[0,0,0,0]);a=new Arena(Number(w[1]),Number(w[2]),++profiles+1);receipts=[];continue;}let result;const i=Number(w[1]),r=receipts[i],s=Number(w[2]);switch(op){case 'alloc':assert.equal(i,receipts.length);receipts.push(a.alloc(s));result=receipts[i]?'1':'0';break;case 'close':result=a.close(r)?'1':'0';break;case 'read':result=a.read(r,s)?.toString()??'-';break;case 'write':result=a.write(r,s,BigInt(w[3]))?'1':'0';break;case 'trim':result=String(a.trim());break;case 'foreign':result=a.close(f)?'1':'0';break;default:throw Error(op);}assert.equal(result,w.at(-5),line);assert.deepEqual(a.usage(),w.slice(-4).map(Number),line);a.audit();operations++;}
assert.equal(profiles,5);assert.equal(operations,10421);assert.deepEqual(a.usage(),[0,0,0,0]);assert(foreign.close(f));assert.equal(foreign.trim(),56);foreign.audit();
console.log(`STABLE_JS_REPLAY_PASS profiles=${profiles} operations=${operations}`);
