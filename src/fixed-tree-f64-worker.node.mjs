import {isMainThread, parentPort, workerData} from 'node:worker_threads';

// Fixed private worker entry. Report completion only after all writes.
// The parent waits for both the receipt and successful exit.
if (isMainThread) throw new Error('reduction worker requires worker thread');
const {input, output, begin, end} = workerData;
if (!(input instanceof SharedArrayBuffer) || !(output instanceof SharedArrayBuffer) || input === output ||
    input.byteLength % 8 || output.byteLength % 8 || !Number.isSafeInteger(begin) ||
    !Number.isSafeInteger(end) || begin < 0 || end < begin || end > Math.floor(input.byteLength / 16) ||
    output.byteLength / 8 !== Math.ceil(input.byteLength / 16)) {
  throw new RangeError('invalid reduction worker range or buffers');
}
const source = new Float64Array(input), target = new Float64Array(output);
for (let i = begin; i < end; i++) target[i] = source[2*i] + source[2*i+1];
parentPort.postMessage({kind: 'range-complete', begin, end});
