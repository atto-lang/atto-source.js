// Trusted host worker bridge. Operation settlement must mean that all physical
// accesses to the supplied buffer have stopped, including on error. Do not
// pass a Promise.race timeout or early abort notification as completion.
export function launchTrackedIo(ledger,handler,bytes,operation){
  if(!Number.isSafeInteger(bytes)||bytes<0||typeof operation!=='function')throw new TypeError('I/O arguments');
  const buffer=new Uint8Array(bytes); // allocate before charging the obligation
  const ticket=ledger.launchIo(handler);
  const completion=(async()=>{
    // Publish the request handle before invoking trusted worker code.
    await Promise.resolve();
    let outcome;
    try{outcome={kind:'ok',value:await operation(buffer)};}
    catch(error){outcome={kind:'error',error};}
    const result={ticket,buffer,outcome};
    ledger.completeIo(ticket);
    return result;
  })();
  return Object.freeze({requestCancel:()=>ledger.requestCancel(ticket),completion});
}
