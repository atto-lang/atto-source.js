// Host-only serialized reference. take() is the publication boundary, not a promise to publish later.
export function createPublicationGate(capacity) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 256) throw new RangeError('capacity');
  let phase=0, next=0;
  const entries=new Map();
  function issue() {
    if(phase!==0 || entries.size>=capacity || next>=Number.MAX_SAFE_INTEGER)return null;
    const token=Object.freeze({id:next++});entries.set(token,{ready:false,value:0});return token;
  }
  function stage(token,value) {
    const e=entries.get(token);
    if(phase!==0 || !e || e.ready || !Number.isSafeInteger(value))return false;
    e.value=value;e.ready=true;return true;
  }
  function take(token) {
    const e=entries.get(token);
    if(phase!==0 || !e || !e.ready)return null;
    entries.delete(token);return Object.freeze({id:token.id,value:e.value});
  }
  function transition(target) {
    if(!Number.isInteger(target)||target<0||target>3||(phase===3&&target!==3))return null;
    phase=target;
    if(!phase)return [];
    const cancelled=[...entries.keys()].map(t=>t.id);entries.clear();return cancelled;
  }
  return Object.freeze({issue,stage,take,transition,pending:()=>entries.size});
}
