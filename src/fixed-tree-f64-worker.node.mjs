import {isMainThread, workerData} from 'node:worker_threads';

// Fixed private worker entry. No messages, dynamic code or exposed output
// before the parent observes successful exit.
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
