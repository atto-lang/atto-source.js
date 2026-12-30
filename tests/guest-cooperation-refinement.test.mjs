import test from 'node:test';
import assert from 'node:assert/strict';
import {GuestCooperationBudget,GuestFuelExhausted,GuestCooperationFailed} from '../src/guest-cooperation-budget.mjs';

test('every poll phase and bounded weight refines integer accounting across dispatch reset',()=>{
  let checked=0;
  for(let phase=0;phase<128;phase++) for(let weight=1;weight<=128;weight++){
    const meter=new GuestCooperationBudget(256);
    if(phase)assert.equal(meter.charge_operation(phase),false);
    meter.begin_dispatch();
    const total=phase+weight;
    assert.equal(meter.charge_operation(weight),total>=128);
    assert.equal(meter.slow_polls_due,Math.floor(total/128));
    assert.equal(meter.remaining_fuel,256-total);
    assert.equal(meter.work_units_this_dispatch,weight);
    const remainder=total%128;
    const until=128-remainder;
    assert.equal(meter.charge_operation(until),true);
    assert.equal(meter.slow_polls_due,Math.floor(total/128)+1);
    checked++;
  }
  assert.equal(checked,16384);
});
test('denied fuel charge cannot advance phase or fairness; exact final charge remains possible',()=>{
  for(let phase=0;phase<128;phase++){
    const meter=new GuestCooperationBudget(phase+1);
    if(phase)meter.charge_operation(phase);
    meter.begin_dispatch();
    assert.throws(()=>meter.charge_operation(2),GuestFuelExhausted);
    assert.equal(meter.remaining_fuel,1);
    assert.equal(meter.slow_polls_due,0);
    assert.equal(meter.work_units_this_dispatch,0);
    assert.equal(meter.charge_operation(1),phase===127);
    assert.equal(meter.remaining_fuel,0);
  }
});
test('swallowed reentrant poll operations poison task before later dispatch',()=>{
  for(const reenter of [m=>m.begin_dispatch(),m=>m.charge_operation(1),m=>m.charge_backedge(),m=>m.charge_and_poll(1,()=>{})]){
    const meter=new GuestCooperationBudget(256);
    assert.throws(()=>meter.charge_and_poll(128,receipt=>{
      assert(Object.isFrozen(receipt));
      assert.throws(()=>reenter(meter),GuestCooperationFailed);
    }),GuestCooperationFailed);
    assert.equal(meter.remaining_fuel,128);
    assert.equal(meter.slow_polls_due,1);
    assert.throws(()=>meter.begin_dispatch(),GuestCooperationFailed);
    assert.throws(()=>meter.charge_operation(1),GuestCooperationFailed);
  }
});
