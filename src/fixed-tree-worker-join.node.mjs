// A clean exit alone is not evidence that a reduction range was completed.
// The fixed worker must report exactly one matching range and exit normally.
export function joinReductionWorker(child, begin, end) {
  return new Promise((resolve, reject) => {
    let failure, receipts = 0;
    child.on('message', message => {
      receipts++;
      if (receipts !== 1 || message?.kind !== 'range-complete' ||
          message.begin !== begin || message.end !== end) {
        failure = new Error('invalid reduction completion receipt');
      }
    });
    child.once('messageerror', err => { failure = err; });
    child.once('error', err => { failure = err; });
    child.once('exit', code => {
      if (failure || code !== 0 || receipts !== 1) {
        reject(failure || new Error(`reduction worker incomplete: exit ${code}, receipts ${receipts}`));
      } else resolve();
    });
  });
}
