// Preserve ordinary Error identity and primitive diagnostics without coercing
// arbitrary thrown objects. A hostile coercion or proxy must not interrupt
// retirement of other callbacks after the arbiter has already settled.
export function normalizeSelectFailure(error) {
  try {
    if (typeof Error.isError === 'function' ? Error.isError(error) : error instanceof Error)
      return error;
  } catch {
    // The instanceof fallback can encounter a revoked proxy.
  }
  if (error !== null && (typeof error === 'object' || typeof error === 'function'))
    return new Error('non-Error object thrown by select callback');
  return new Error(String(error));
}
