// Emit self-contained ESM for file: and blob: worker hosts. Only validated
// numeric constants and compiler-owned expressions enter this template.
export function memorySlot(initial, bool = false) {
  return ` const memory = new WebAssembly.Memory({initial:1, maximum:1, shared:false});
 const view = new DataView(memory.buffer);
 const slot = {
   get value(){ return ${bool ? 'view.getUint8(0) === 1' : 'view.getBigInt64(0,true)'}; },
   set value(n){ ${bool ? 'view.setUint8(0,Number(n))' : 'view.setBigInt64(0,n,true)'}; }
 };
 slot.value = ${initial};`;
}

// One endpoint serializes requests across the whole group. Slot IDs never
// get reused, so a delayed send cannot reach a replacement incarnation.
export function groupHandler(capacity) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1024)
    throw new RangeError('E_ACTOR_GROUP_CAPACITY');
  return `
const group = new Map();
export async function receive(mail,self) {
  const {id,op} = mail ?? {};
  if (!Number.isSafeInteger(id) || id < 1 || id > ${capacity})
    throw new Error('E_ACTOR_REF');
  let result;
  if (op === 'start') {
    if (group.has(id)) throw new Error('E_ACTOR_ALREADY_STARTED');
    const actor = await create_tenant({tenant:'actor-'+id,generation:1});
    result = await actor.on_message();
    group.set(id,actor);
  } else {
    const actor = group.get(id);
    if (!actor) throw new Error('E_ACTOR_INACTIVE');
    try {
      if (op === 'stop') {
        await actor.on_stop?.();
        group.set(id,null);
        result = {stopped:true};
      } else if (op === 'drain' && actor.on_drain) {
        result = await actor.on_drain();
      } else if (op === 'route') {
        result = await actor.on_route({actor_id:1,wire_type:mail.wire_type,buffer:mail.buffer});
      } else throw new Error('E_ACTOR_GROUP_OP');
    } catch (error) {
      if (error?.actor_failure?.kind === 'panic') group.set(id,null);
      throw error;
    }
  }
  self.respond(result);
  self.done();
}
`;
}
