// Codegen-only recognizer for already validated backend-local ProgramIRV2.
// Never use this as source or persisted-IR admission. An immutable capture
// read has no guest effect; both scalar arms are literals and cannot observe
// the eliminated Result binding. No new serialized IR kind or ABI.
export function selectTrapStatusProjection(expr) {
  if(expr?.kind!=='trapLocal'||!Number.isSafeInteger(expr.slot)||expr.slot<0)return null;
  const init=expr.init, body=expr.body;
  if(init?.kind!=='trap'||init.mode!=='normalize'||init.operandType!=='option<int>'||
     init.inner?.kind!=='optionCapture'||!Number.isSafeInteger(init.inner.slot)||
     init.inner.slot<0||init.inner.slot===expr.slot)return null;
  if(body?.kind!=='if'||body.yes?.kind!=='int'||body.no?.kind!=='int')return null;
  const cond=body.condition;
  if(cond?.kind!=='trapMethod'||!['is_ok','is_err'].includes(cond.name)||
     cond.receiver?.kind!=='trapCapture'||cond.receiver.slot!==expr.slot)return null;
  return cond.name==='is_ok';
}
