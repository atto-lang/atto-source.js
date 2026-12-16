import assert from 'node:assert/strict';
import test from 'node:test';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {splitRows} from '../src/parallel-partition.mjs';

if (!isMainThread) {
  const {buffer, rows, workers, worker} = workerData;
  const cells = new Uint32Array(buffer);
  const range = splitRows(BigInt(rows), workers, worker);
  let sum = 0;
  for (let i=Number(range.begin); i<Number(range.end); i++) {
    cells[i] += 3 * i + 1;
    sum += cells[i];
  }
  parentPort.postMessage(sum);
} else {
  test('unsigned 64-bit ranges match independent BigInt products', () => {
    const max = (1n<<64n)-1n;
    let checks = 0;
    for (const rows of [0n,1n,2n,3n,7n,8n,9n,63n,64n,max/2n,max-1n,max]) {
      for (let workers=1; workers<=256; workers++) {
        let previous=0n;
        for (let w=0; w<workers; w++) {
          const range=splitRows(rows,workers,w);
          assert.equal(range.begin,previous);
          assert.equal(range.begin,rows*BigInt(w)/BigInt(workers));
          assert.equal(range.end,rows*BigInt(w+1)/BigInt(workers));
          assert.ok(range.end>=range.begin && range.end<=rows);
          previous=range.end; checks++;
        }
        assert.equal(previous,rows);
        assert.throws(()=>splitRows(rows,workers,workers),RangeError);
      }
      for(const workers of [0xfffffffe,0xffffffff]) for(const w of [0,1,Math.floor(workers/2),workers-2,workers-1]) {
        const range=splitRows(rows,workers,w);
        assert.equal(range.begin,rows*BigInt(w)/BigInt(workers));
        assert.equal(range.end,rows*BigInt(w+1)/BigInt(workers));
        checks++;
      }
    }
    assert.equal(checks,394872);
    for(const args of [[-1n,1,0],[1n<<64n,1,0],[1,1,0],[1n,0,0],[1n,2.5,0],[1n,1,-1],[1n,0x100000000,0],[1n,1,0n]]) assert.throws(()=>splitRows(...args),RangeError);
  });
  test('real Node workers update disjoint typed-array ranges and join before reading', async () => {
    for(const rows of [0,1,3,33,129]) for(const workers of [1,2,4,7]) {
      const buffer=new SharedArrayBuffer((rows+2)*4), cells=new Uint32Array(buffer);
      cells.fill(0xa5a5a5a5);
      for(let i=0;i<rows;i++)cells[i]=2*i+5;
      const sums=await Promise.all(Array.from({length:workers},(_,worker)=>new Promise((resolve,reject)=>{
        const child=new Worker(new URL(import.meta.url),{workerData:{buffer,rows,workers,worker}});
        let value;
        child.once('message',sum=>{value=sum;});
        child.once('error',reject);
        child.once('exit',code=>code===0&&Number.isSafeInteger(value)?resolve(value):reject(new Error('worker did not complete')));
      })));
      let expected=0;
      for(let i=0;i<rows;i++){assert.equal(cells[i],5*i+6);expected+=cells[i];}
      assert.equal(sums.reduce((a,b)=>a+b,0),expected);
      assert.equal(cells[rows],0xa5a5a5a5);assert.equal(cells[rows+1],0xa5a5a5a5);
    }
  });
}
