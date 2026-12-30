import {openSync,readSync,closeSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

import {lowerRir2} from './rir2-core.mjs';
export {lowerRir2,lowerOwnedRegion} from './rir2-core.mjs';

const maxBytes=11+256*6;
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (!['module','certificate'].includes(process.argv[3])) throw new TypeError('select module or certificate');
  const input=Buffer.alloc(maxBytes+1), fd=openSync(process.argv[2],'r');
  let size=0,n;
  try {
    while(size<input.length && (n=readSync(fd,input,size,input.length-size,null))) size+=n;
  } finally { closeSync(fd); }
  process.stdout.write(lowerRir2(input.subarray(0,size))[process.argv[3]]);
}
