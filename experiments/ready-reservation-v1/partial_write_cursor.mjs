// Serialized host reference for owned partial-write cursor, not Node stream or guest ABI.
function verify(){
  const assert=(v,msg)=>{if(!v)throw Error(msg);};
  // Serialized, trusted sink reference. No host callback identity or actual scheduler.
  class Cursor {
    constructor(bytes){
      if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>65536)throw Error("record bounds");
      this.bytes=bytes.slice();this.offset=0;this.result=0;this.released=false;
    }
    snapshot(){return {offset:this.offset,result:this.result,charge:this.bytes.length,released:this.released};}
    suffix(){return this.result===0?this.bytes.slice(this.offset):null;}
    apply(kind,count){
      if(this.result!==0)return false;
      if(kind==="retry")return count===0;
      if(kind==="failure"&&count===0){this.result=2;return true;}
      if(kind!=="write"||!Number.isSafeInteger(count)||count<1||count>this.bytes.length-this.offset)return false;
      this.offset+=count;
      if(this.offset===this.bytes.length)this.result=1;
      return true;
    }
    release(){
      if(!this.result||this.released)return false;
      this.bytes=new Uint8Array(0);this.released=true;return true;
    }
    clone(){
      const c=Object.create(Cursor.prototype);c.bytes=this.bytes.slice();c.offset=this.offset;c.result=this.result;c.released=this.released;return c;
    }
  }
  const profiles=[];
  for(let len=1;len<=8;len++){
    const input=Uint8Array.from({length:len},(_,i)=>(i*73)%256);
    const initial=new Cursor(input),queue=[initial],seen=new Set([JSON.stringify(initial.snapshot())]);
    let transitions=0,denials=0,suffixBytes=0;
    for(let i=0;i<queue.length;i++){
      const a=queue[i],s=a.snapshot(),key=JSON.stringify(s);
      assert(s.offset>=0&&s.offset<=len,"cursor range");
      assert(s.result!==0||s.offset<len&&s.charge===len,"pending charge");
      assert(s.result!==1||s.offset===len,"complete success");
      assert(s.result!==2||s.offset<len,"failure prefix");
      assert(s.charge===(s.released?0:len),"retained charge");
      const suffix=a.suffix();
      if(s.result===0){
        assert(suffix.length===len-s.offset,"suffix length");
        for(let j=0;j<suffix.length;j++){assert(suffix[j]===input[s.offset+j],"suffix bytes");suffixBytes++;}
        suffix.fill(255);assert(a.suffix()[0]===input[s.offset],"owned payload");
      }else assert(suffix===null,"terminal access");
      const attempt=(label,k)=>{
        const b=a.clone(),expected={...s};
        let ok=false;
        if(label==="release"){ok=s.result!==0&&!s.released;if(ok){expected.charge=0;expected.released=true;}}
        else if(s.result===0){
          if(label==="retry"&&k===0)ok=true;
          if(label==="failure"&&k===0){ok=true;expected.result=2;}
          if(label==="write"&&Number.isSafeInteger(k)&&k>0&&k<=len-s.offset){ok=true;expected.offset+=k;if(expected.offset===len)expected.result=1;}
        }
        const actual=label==="release"?b.release():b.apply(label,k);
        transitions++;assert(ok===actual,"operation result");
        const z=JSON.stringify(b.snapshot());assert(z===JSON.stringify(expected),"state refinement");
        if(!ok){denials++;assert(z===key,"rejection atomicity");}
        if(!seen.has(z)){seen.add(z);queue.push(b);}
      };
      for(let k=-1;k<=len+1;k++)attempt("write",k);
      for(const k of [NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER+1])attempt("write",k);
      attempt("retry",0);attempt("retry",1);attempt("failure",0);attempt("failure",1);attempt("unknown",0);attempt("release",0);
    }
    profiles.push({len,states:seen.size,transitions,denials,suffixBytes});
  }
  const payload=new Uint8Array([0,0xc3,0xa9,0xf0,0x9f,0x98,0x80]);
  const r=new Cursor(payload);payload.fill(255);
  assert(r.suffix()[0]===0&&r.apply("write",2)&&r.apply("retry",0)&&r.apply("write",5),"UTF8/NUL ownership");
  assert(!r.apply("failure",0)&&r.release()&&!r.release(),"one-shot terminal release");
  return {profiles,boundary:"PASS"};
}
console.log(JSON.stringify(verify(),null,2));
