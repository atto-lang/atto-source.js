import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectSqlLiteralUnit} from '../src/sql-literal-unit.node.mjs';

// Independent first-closing-delimiter oracle; compare actual source-unit admission.
test('raw-fence delimiter census',()=>{
  const quotes=["'",'"',String.fromCharCode(96)];
  const alphabet=[...quotes,'|','\\','a','\n'];
  let compared=0,accepted=0,rejected=0;
  function visit(body,depth){
    for(const q of quotes)for(let n=1;n<=3;n++){
      const pipes='|'.repeat(n);
      const oracle=new RegExp(q+'\\|'.repeat(n)+'(?!\\|)');
      const tail=body+q+pipes;
      const first=oracle.exec(tail);
      const source='sql<>'+pipes+q+tail+';';
      const want=first.index===body.length;
      let result;
      try{result=collectSqlLiteralUnit('demo','unit.atto',Buffer.from(source));}
      catch(e){if(!(e instanceof TypeError))throw e;}
      assert.equal(result!==undefined,want,JSON.stringify(source));
      if(want){assert.equal(result.length,1);assert.equal(result[0].payload,body);accepted++;}
      else rejected++;
      compared++;
    }
    if(depth)for(const ch of alphabet)visit(body+ch,depth-1);
  }
  visit('',4);
  assert.equal(compared,25209);
  assert.equal(accepted+rejected,compared);
  console.log(compared+' comparisons, '+accepted+' accepted, '+rejected+' rejected');
});
