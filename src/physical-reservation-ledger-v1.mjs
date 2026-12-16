// Trusted host accounting only. A reclaim acknowledgement is NOT proof of free.
// Capture trusted initialization intrinsics; no hostile-realm sandbox claim.
const MAX=(1n<<64n)-1n;
const MAX_NAMESPACE=(1n<<24n)-1n;
const SEQUENCE_LIMIT=(1n<<40n)-1n;
function mintLedgerNamespace(){return namespaceMintDescriptor.value();}
const NativeArray=Array,nativeDefine=Object.defineProperty,nativeFreeze=Object.freeze;
const nativeCreate=Object.create,nativeGetDescriptor=Object.getOwnPropertyDescriptor;
const nativeSafeInteger=Number.isSafeInteger,NativeRangeError=RangeError;
// Share namespace issuance across duplicate module instances in one JS realm.
const NativeGlobal=globalThis;
const ticketIssuerKey=Symbol.for('atto.physical-reservation-ledger.ticket-issuer.v1');
let issuerDescriptor=nativeGetDescriptor(NativeGlobal,ticketIssuerKey);
if(issuerDescriptor===undefined){
 let nextNamespace=1n;
 const issuer=nativeCreate(null);
 nativeDefine(issuer,'mint',{value:()=>{if(nextNamespace===0n||nextNamespace>MAX_NAMESPACE)return 0n;return nextNamespace++;},enumerable:true});
 nativeFreeze(issuer);
 nativeDefine(NativeGlobal,ticketIssuerKey,{value:issuer,writable:false,enumerable:false,configurable:false});
 issuerDescriptor=nativeGetDescriptor(NativeGlobal,ticketIssuerKey);
}
const namespaceMintDescriptor=issuerDescriptor&&nativeGetDescriptor(issuerDescriptor.value,'mint');
if(!namespaceMintDescriptor||typeof namespaceMintDescriptor.value!=='function')throw new NativeRangeError('ticket namespace issuer unavailable');
export function createPhysicalReservationLedger(cap,capacity=2,physicalCap=cap){
 if(typeof cap!=='bigint'||cap<0n||cap>MAX||typeof physicalCap!=='bigint'||physicalCap<0n||physicalCap>MAX||!nativeSafeInteger(capacity)||capacity<1||capacity>65536)throw new NativeRangeError('ledger configuration');
 const ticketNamespace=mintLedgerNamespace();
 let nextTicketSequence=1n;
 const slots=new NativeArray(capacity);
 for(let i=0;i<capacity;i++){
  nativeDefine(slots,i,{__proto__:null,value:{__proto__:null,generation:1n,charge:0n,reserved:0n,receipt:null,ticket:0n}});
 }
 let used=0n,physicalUsed=0n;
 // Synchronous trusted realm: no await or callbacks between paired updates.
 function fits(bytes,reserved){
  if(typeof bytes!=='bigint'||bytes<=0n||bytes>MAX||typeof reserved!=='bigint'||reserved<bytes||reserved>MAX)throw new NativeRangeError('invalid charge/reservation');
  return bytes<=cap-used&&reserved<=physicalCap-physicalUsed;
 }
 return nativeFreeze({
  get used(){return used;},
  get reserved(){return physicalUsed;},
  usage(){return nativeFreeze({charged:used,reserved:physicalUsed});},
  reserve(bytes,reserved=bytes){
   if(!fits(bytes,reserved))return null;
   for(let i=0;i<capacity;i++){
    const entry=slots[i];
    if(entry.receipt!==null||entry.ticket!==0n||entry.generation===MAX)continue;
    const receipt=nativeFreeze(nativeCreate(null));
    entry.receipt=receipt;entry.charge=bytes;entry.reserved=reserved;used+=bytes;physicalUsed+=reserved;return receipt;
   }
   return null;
  },
  acknowledgeReclaim(receipt){
   if(receipt===null||typeof receipt!=='object')return false;
   for(let i=0;i<capacity;i++){
    const entry=slots[i];
    if(entry.receipt!==receipt)continue;
    used-=entry.charge;physicalUsed-=entry.reserved;entry.charge=0n;entry.reserved=0n;entry.receipt=null;entry.generation++;return true;
   }
   return false;
  },
  // Scalar receipt path. Tokens are globally unique within this module realm.
  reserveToken(bytes,reserved=bytes){
   if(!fits(bytes,reserved))return 0n;
   for(let i=0;i<capacity;i++){
    const entry=slots[i];
    if(entry.receipt!==null||entry.ticket!==0n||entry.generation===MAX)continue;
    if(ticketNamespace===0n||nextTicketSequence===0n||nextTicketSequence>=SEQUENCE_LIMIT)return 0n;
    const ticket=(ticketNamespace<<40n)|nextTicketSequence++;
    entry.ticket=ticket;entry.charge=bytes;entry.reserved=reserved;used+=bytes;physicalUsed+=reserved;return ticket;
   }
   return 0n;
  },
  acknowledgeReclaimToken(ticket){
   if(typeof ticket!=='bigint'||ticket===0n||ticket===MAX)return false;
   for(let i=0;i<capacity;i++){
    const entry=slots[i];
    if(entry.ticket!==ticket)continue;
    used-=entry.charge;physicalUsed-=entry.reserved;entry.charge=0n;entry.reserved=0n;entry.ticket=0n;entry.generation++;return true;
   }
   return false;
  }
 });
}
