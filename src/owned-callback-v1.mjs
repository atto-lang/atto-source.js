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
