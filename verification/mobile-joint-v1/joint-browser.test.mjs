import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {createJointAdmission} from './joint-browser.mjs';
const g=createJointAdmission(),md=createHash('sha256'),b=Buffer.alloc(56);let h=0,steps=0;
for(const line of (await readFile(process.argv[2],'utf8')).trim().split('\n')){const o=BigInt(++h),cap=1+Math.floor((h-1)/32768),history=[],live=new Map();assert.equal(g.open(o,cap,1),1);
 for(const [op,...expected] of JSON.parse(line)){let r,t=777n,e=888n;
 if(op===0||op===1||op===7){[r,t,e]=g.begin(o+BigInt(op===7),0,7+Number(op===1));if(r===1){history.push([t,e]);live.set(e,t);}}
 else if(op===2||op===3){const [id,ep]=history[0]??[999n,0n];r=g.failClosed(o,id,ep+BigInt(op===3));if(r===1)live.delete(ep);}
 else r=g.transition(o,({4:2,5:0,6:3})[op]);
 const vals=[BigInt(r),t,e,...g.snapshot()];assert.deepEqual(vals,expected.map(BigInt));vals.forEach((x,i)=>b.writeBigInt64LE(x,i*8));md.update(b);steps++;
 }for(const [e,t] of live)assert.equal(g.failClosed(o,t,e),1);assert.equal(g.transition(o,3),1);assert.equal(g.release(o),1);
}assert.equal(h,98304);assert.equal(steps,491520);const digest=md.digest('hex');assert.equal(digest,'0dd4e9ec83a2ca5b8c31168dfd461684f3e6ab09ec608afe32dee88ba6646287');console.log('JOINT_JS_PASS',h,steps,digest);
const edge=createJointAdmission();assert.equal(edge.open((1n<<64n)-1n,256,1),1);const ids=[];for(let i=0;i<256;i++){const [r,t,e]=edge.begin((1n<<64n)-1n,0,i);assert.equal(r,1);ids.push([t,e]);}assert.equal(edge.begin((1n<<64n)-1n,0,300)[0],0);assert.equal(edge.transition((1n<<64n)-1n,3),1);assert.equal(edge.release((1n<<64n)-1n),0);for(const [t,e] of ids)assert.equal(edge.failClosed((1n<<64n)-1n,t,e),1);assert.equal(edge.release((1n<<64n)-1n),1);assert.equal(edge.open(1n,1,1),0);console.log('JOINT_JS_CAPACITY_PASS 256');
