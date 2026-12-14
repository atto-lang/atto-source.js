// HOST_ONLY: serialized policy substrate; caller must own the authoritative commit coordinator.
export class ReadyPolicyState {
  #p; #history; #head=0; #size=0; #credit=0n; #last=0n; #count=0n; #committed=false;
  static #MAX=9223372036854775807n;
  constructor(config,capacity) {
    const {rate,period,burst,cooldown,limit}=config;
    const p={rate,period,burst,cooldown,limit};
    if(!Number.isSafeInteger(capacity)||capacity<1||capacity>1000000||
       Object.values(p).some(v=>typeof v!=="bigint"||v<0n||v>ReadyPolicyState.#MAX)||
       rate>BigInt(capacity)||(rate===0n?(period!==0n||burst!==0n):
       (period===0n||burst>rate||burst>ReadyPolicyState.#MAX/period)))
      throw new RangeError("invalid bounded Ready policy");
    this.#p=Object.freeze(p);this.#history=new BigInt64Array(capacity);
    this.#credit=burst*period;
  }
  #valid(now){return typeof now==="bigint"&&now>=0n&&now<=ReadyPolicyState.#MAX&&(!this.#committed||now>=this.#last)}
  #expired(now){
    let n=0;
    while(n<this.#size&&now-this.#history[(this.#head+n)%this.#history.length]>=this.#p.period)n++;
    return n;
  }
  #available(now){
    const {rate,period,burst}=this.#p;if(!burst)return 0n;
    const cap=burst*period,gap=cap-this.#credit,delta=now-this.#last;
    const threshold=gap/rate+(gap%rate===0n?0n:1n);
    return delta>=threshold?cap:this.#credit+rate*delta;
  }
  probe(now){
    if(!this.#valid(now))return "invalid";
    const {rate,period,burst,cooldown,limit}=this.#p;
    if((limit&&this.#count>=limit)||(this.#committed&&now-this.#last<cooldown))return "blocked";
    if(rate&&BigInt(this.#size-this.#expired(now))>=rate)return "blocked";
    if(burst&&this.#available(now)<period)return "blocked";
    return "eligible";
  }
  try_commit(now,authorized){
    if(authorized!==true||this.probe(now)!=="eligible")return false;
    const {rate,period,burst,limit}=this.#p;
    if(rate){const n=this.#expired(now);this.#head=(this.#head+n)%this.#history.length;this.#size-=n;
      this.#history[(this.#head+this.#size)%this.#history.length]=now;this.#size++;}
    if(burst)this.#credit=this.#available(now)-period;
    if(limit)this.#count++;
    this.#last=now;this.#committed=true;return true;
  }
  // Earliest eligible tick assuming no intervening commits. No reservation or
  // scheduling side effect. Only ready/future results carry a tick.
  next_eligible(now){
    if(!this.#valid(now))return {kind:"invalid",tick:null};
    const {rate,period,burst,cooldown,limit}=this.#p;
    if(limit&&this.#count>=limit)return {kind:"exhausted",tick:null};
    let t=now;const later=x=>{if(x>t)t=x};
    if(this.#committed)later(this.#last+cooldown);
    if(rate&&BigInt(this.#size-this.#expired(now))>=rate)later(this.#history[this.#head]+period);
    if(burst){const gap=period-this.#available(now);if(gap>0n)later(now+gap/rate+(gap%rate===0n?0n:1n));}
    return t>ReadyPolicyState.#MAX?{kind:"out_of_range",tick:null}:
      {kind:t===now?"ready":"future",tick:t};
  }
}
