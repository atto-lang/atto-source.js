import { assignedCellSchedule, verifyAssignedCellSchedule } from '../src/ssa-assigned-cell-reference-v1.mjs';
function testAssignedCellReference(){
 let accepted=0,rejected=0,mutants=0;
 for(let i=0;i<7**6;i++){let k=i;const b=[];for(let d=0;d<6;d++){let s=k%7;k=Math.floor(k/7);if(s)b.push([d,s-1]);}
 for(const cap of [false,true]){const steps=assignedCellSchedule(b,cap);if(steps===null){if(cap)throw Error("unexpected denial");rejected++;continue;}
 if(!verifyAssignedCellSchedule(b,steps,cap))throw Error("invalid schedule");
 accepted++;if(steps.length){if(verifyAssignedCellSchedule(b,steps.slice(1),cap))throw Error("mutant accepted");mutants++;}
 }}
 if(accepted!==183185||rejected!==52113||mutants!==183057)throw Error("census mismatch");
 for(const invalid of [[[0,1],[0,2]],[[6,1]],[[0,-1]],[[0,1,2]]]){let denied=false;try{assignedCellSchedule(invalid,true);}catch{denied=true;}if(!denied)throw Error("malformed admitted");}
 return {accepted,rejected,mutants,malformed:4};
}
console.log(JSON.stringify(testAssignedCellReference()));
