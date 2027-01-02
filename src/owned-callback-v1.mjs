// Internal synchronous runtime primitive for a single transferred capture.
// The compiler must prove unique transfer and synchronous body/destructor
// before using this path. No JS function or receiver crosses actor boundaries.
export function ownedCallback(capture, body, release) {
  if (typeof body !== 'function' || typeof release !== 'function')
    throw new TypeError('invalid capture operations');
  let state = 'live';
  function dispose() {
    // Invalidate every alias before entering user cleanup, even if it fails.
    state = 'closed';
    const owned = capture;
    capture = body = undefined;
    const destroy = release;
    release = undefined;
    destroy(owned);
  }
  function invoke(evaluate) {
    if (state !== 'live') throw new Error('E_CAPTURE_UNAVAILABLE');
    state = 'evaluating';
    let input;
    try {
      input = evaluate();
    } catch (error) {
      state = 'live';
      throw error;
    }
    state = 'consumed';
    let result;
    try {
      result = body(capture, input);
    } catch (failure) {
      try { dispose(); }
      catch (cleanup) {
        throw new AggregateError([failure, cleanup], 'callback and cleanup failed');
      }
      throw failure;
    }
    dispose();
    return result;
  }
  function drop() {
    if (state === 'closed') return;
    if (state !== 'live') throw new Error('E_CAPTURE_UNAVAILABLE');
    dispose();
  }
  return Object.freeze({invoke, drop});
}

// Internal actor-local host profile. All acquisition and release operations
// are synchronous. Only argument evaluation and the consuming body may park.
export function ownedAsyncCallback(entries, body) {
  const count = Array.isArray(entries) ? entries.length : 0;
  if (!Number.isInteger(count) || count < 1 || count > 4 ||
      typeof body !== 'function') throw new TypeError('invalid async capture plan');
  // Snapshot all operations before acquiring anything, including getters.
  const plan = Array.from({length:count}, (_, index) => {
    const {acquire,release} = entries[index];
    if (typeof acquire !== 'function' || typeof release !== 'function')
      throw new TypeError('invalid async capture operations');
    return {acquire,release};
  });
  const values = [];
  let state = 'initializing';
  function dispose(errors) {
    state = 'closed';
    body = undefined;
    while (values.length) {
      const value = values.pop();
      const {release} = plan[values.length];
      try { release(value); } catch (error) { errors.push(error); }
    }
    plan.length = 0;
    if (errors.length === 1) throw errors[0];
    if (errors.length) throw new AggregateError(errors,'async callback disposal failed');
  }
  try {
    for (const {acquire} of plan) values.push(acquire());
  } catch (failure) { dispose([failure]); }
  state = 'live';

  async function invoke(evaluate) {
    if (state !== 'live') throw new Error('E_CAPTURE_UNAVAILABLE');
    state = 'evaluating';
    let input;
    try { input = await evaluate(); }
    catch (failure) { state = 'live'; throw failure; }
    state = 'consumed';
    let result;
    try { result = await body(...values,input); }
    catch (failure) { dispose([failure]); }
    dispose([]);
    return result;
  }
  function drop() {
    if (state === 'closed') return;
    if (state !== 'live') throw new Error('E_CAPTURE_UNAVAILABLE');
    dispose([]);
  }
  return Object.freeze({invoke,drop});
}
