// Standalone serialized JavaScript reference and exhaustive bounded refinement test.
// No production scheduler, worker concurrency or guest ABI.
function run() {
  // Serialized host reference; no guest ABI or actual scheduler.
  class ReadyTable {
    constructor(cap, limit, table) {
      if (!Number.isSafeInteger(cap) || cap < 1 || cap > 1024 ||
          !Number.isSafeInteger(limit) || limit < 1 ||
          !Number.isSafeInteger(table) || table < 1) throw Error("bad bounds");
      this.table=table; this.limit=limit; this.sealed=false;
      this.slots=Array.from({length:cap},()=>({serial:0,phase:0,identity:null,retired:false,outcome:0}));
      this.queue=new Int32Array(cap); this.head=0; this.count=0;
    }
    static valid(id) {return Array.isArray(id)&&id.length===4&&id.every(x=>Number.isSafeInteger(x)&&x>0);}
    static same(a,b) {return a!==null&&b!==null&&a.length===b.length&&a.every((v,i)=>v===b[i]);}
    reserve(id) {
      if(this.sealed||!ReadyTable.valid(id)||this.slots.some(s=>s.phase&&ReadyTable.same(s.identity,id)))return null;
      const i=this.slots.findIndex(s=>!s.phase&&s.serial<this.limit);
      if(i<0)return null;
      const s=this.slots[i]; s.serial++;s.phase=1;s.identity=Object.freeze(id.slice());
      return Object.freeze({table:this.table,slot:i,serial:s.serial,identity:s.identity});
    }
    match(t) {
      if(!t||t.table!==this.table||!Number.isSafeInteger(t.slot)||t.slot<0||t.slot>=this.slots.length||!ReadyTable.valid(t.identity))return null;
      const s=this.slots[t.slot];return s.phase&&s.serial===t.serial&&ReadyTable.same(s.identity,t.identity)?s:null;
    }
    clear(s) {s.phase=0;s.identity=null;s.retired=false;s.outcome=0;}
    arm(t) {const s=this.match(t);if(!s||s.phase!==1||this.sealed)return false;s.phase=2;return true;}
    rollback(t) {const s=this.match(t);if(!s||s.phase!==1)return false;this.clear(s);return true;}
    publish(t,s) {
      if(s.phase!==2||!s.retired||!s.outcome)return;
      if(this.count>=this.slots.length)throw Error("unbacked publication");
      this.queue[(this.head+this.count)%this.queue.length]=t.slot;this.count++;s.phase=3;
    }
    complete(t,o) {const s=this.match(t);if(!s||s.phase!==2||s.outcome||![1,2,3].includes(o))return false;s.outcome=o;this.publish(t,s);return true;}
    retire(t) {const s=this.match(t);if(!s||s.phase!==2||s.retired)return false;s.retired=true;this.publish(t,s);return true;}
    dispatch() {
      if(!this.count)return null;
      const i=this.queue[this.head];this.head=(this.head+1)%this.queue.length;this.count--;
      const s=this.slots[i];if(s.phase!==3)throw Error("invalid ready");
      const receipt={slot:i,serial:s.serial,outcome:s.outcome,identity:s.identity};this.clear(s);return receipt;
    }
    seal() {this.sealed=true;}
    snapshot() {return {sealed:this.sealed,slots:this.slots.map(s=>({...s})),q:Array.from({length:this.count},(_,i)=>this.queue[(this.head+i)%this.queue.length])};}
    clone() {const c=new ReadyTable(this.slots.length,this.limit,this.table);c.sealed=this.sealed;c.slots=this.slots.map(s=>({...s}));c.queue.set(this.queue);c.head=this.head;c.count=this.count;return c;}
  }
  const check=(n,limit)=>{
    const ids=Array.from({length:n+1},(_,i)=>[1,i+1,1,1]);
    const init=new ReadyTable(n,limit,1), key=t=>JSON.stringify(t.snapshot());
    const todo=[init],seen=new Set([key(init)]);let transitions=0,denials=0;
    const assert=(b,m)=>{if(!b)throw Error(m);};
    for(let k=0;k<todo.length;k++){
      const t=todo[k],s=t.snapshot(),live=s.slots.filter(x=>x.phase).length;
      assert(new Set(s.q).size===s.q.length&&s.q.length<=live&&live<=n,"capacity");
      for(let i=0;i<n;i++){
        const x=s.slots[i];
        assert(s.q.includes(i)===(x.phase===3),"queue ownership");
        assert((x.phase===3)===(x.retired&&x.outcome!==0),"readiness");
        if(x.phase<=1)assert(!x.retired&&!x.outcome,"unarmed event");
        if(x.phase===0)assert(x.identity===null,"free identity");
      }
      const add=(f,expected,expectedState)=>{
        const c=t.clone(),before=key(c),actual=f(c);transitions++;
        assert(Boolean(actual)===expected,"return contract");
        if(!expected){assert(key(c)===before,"failure atomicity");denials++;}
        if(expectedState)assert(JSON.stringify(c.snapshot())===JSON.stringify(expectedState),"transition refinement");
        const z=key(c);if(!seen.has(z)){seen.add(z);todo.push(c);}
      };
      const copy=()=>JSON.parse(JSON.stringify(s));
      const reset=x=>{x.phase=0;x.identity=null;x.retired=false;x.outcome=0;};
      const publish=(m,i)=>{let x=m.slots[i];if(x.retired&&x.outcome){x.phase=3;m.q.push(i);}};
      for(const id of ids){
        const i=s.slots.findIndex(x=>!x.phase&&x.serial<limit),ok=!s.sealed&&i>=0&&!s.slots.some(x=>x.phase&&ReadyTable.same(x.identity,id));
        const m=copy();if(ok){m.slots[i].serial++;m.slots[i].phase=1;m.slots[i].identity=id;}
        add(c=>c.reserve(id),ok,m);
      }
      for(let i=0;i<n;i++){
        const x=s.slots[i],ticket={table:1,slot:i,serial:x.serial,identity:x.identity||ids[0]};
        const attempt=(op,ok,mutate)=>{const m=copy();if(ok)mutate(m,m.slots[i]);add(c=>op(c,ticket),ok,m);};
        attempt((c,z)=>c.arm(z),x.phase===1&&!s.sealed,(_,v)=>v.phase=2);
        attempt((c,z)=>c.rollback(z),x.phase===1,(_,v)=>reset(v));
        attempt((c,z)=>c.retire(z),x.phase===2&&!x.retired,(m,v)=>{v.retired=true;publish(m,i);});
        for(const o of [1,2,3])attempt((c,z)=>c.complete(z,o),x.phase===2&&!x.outcome,(m,v)=>{v.outcome=o;publish(m,i);});
        for(const bad of [{...ticket,table:2},{...ticket,serial:x.serial-1},{...ticket,identity:[1,999,2,3]}]){
          add(c=>c.complete(bad,1),false,s);add(c=>c.rollback(bad),false,s);
        }
      }
      const m=copy();if(m.q.length)reset(m.slots[m.q.shift()]);
      add(c=>c.dispatch(),s.q.length>0,m);
      const sealed=copy();sealed.sealed=true;add(c=>{c.seal();return true;},true,sealed);
    }
    return {capacity:n,serialLimit:limit,states:seen.size,transitions,denials};
  };
  const profiles=[check(1,1),check(1,2),check(2,1),check(2,2)];
  // Exercise delayed callback after pre-arm rollback and serial reuse.
  const r=new ReadyTable(1,2,19),id=[1,2,3,4],a=r.reserve(id);
  if(!a||r.complete(a,1)||!r.rollback(a))throw Error("rollback");
  const b=r.reserve(id);if(!b||r.complete(a,1)||r.rollback(a)||!r.arm(b)||r.rollback(b))throw Error("stale/armed rollback");
  if(!r.complete(b,3)||!r.retire(b)||r.dispatch()?.outcome!==3||r.reserve(id))throw Error("failure/exhaustion");
  return {profiles,boundaries:"PASS"};
}
console.log(JSON.stringify(run(),null,2));
