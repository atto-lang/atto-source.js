import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { SourceIdentityRegistry } from '../src/source-identity-registry-v1.node.mjs';

// Shared real-SHA transcript profile, independent of backend storage accounting.
test('exact admission transcript across 38880 transitions',()=>{
    const ops=[['trace-label','site1',['routine','a']],['trace-label','site2',['routine','a']],
        ['named',null,['b']],['named',null,['c']],['named',null,['d']],['trace-label',null,['routine','a']]];
    const hash=createHash('sha256'); let admitted=0,rejected=0;
    for(let h=0;h<7776;h++) {
        const registry=new SourceIdentityRegistry(2,4096); let v=h;
        for(let step=0;step<5;step++) {
            const op=v%6; v=Math.floor(v/6);
            const [domain,site,fields]=ops[op]; let outcome;
            const before=[registry.size,registry.retainedPayloadBytes];
            try { outcome=registry.admit(domain,'pkg',site,fields).toString(); admitted++; }
            catch(e) {
                assert.ok(e instanceof RangeError);
                assert.deepEqual([registry.size,registry.retainedPayloadBytes],before);
                outcome='reject'; rejected++;
            }
            hash.update(`${h}:${step}:${op}:${outcome}:${registry.size}\n`,'ascii');
        }
    }
    assert.deepEqual([admitted,rejected],[22966,15914]);
    assert.equal(hash.digest('hex'),'22a089a0ad2d9cff415978ce7bdb2ec530e9460839714da4a0a9acaf93bc10da');
});
