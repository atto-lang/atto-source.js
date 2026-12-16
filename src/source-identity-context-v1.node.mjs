// Compiler-host source context. The caller must authenticate parser sites and resolved keys.
import { SourceCoordinateIndex } from './source-identity-coordinate-v1.mjs';
import { encodeSourceIdentity } from './source-identity-v1.node.mjs';
import { SourceIdentityRegistry } from './source-identity-registry-v1.node.mjs';

const MAX_SITES=65536, MAX_EXPANSION_DEPTH=128;
function invalid() { throw new RangeError('invalid source identity snapshot or context'); }
const issuer=Object.freeze({});

class Context {
    #pkg; #path; #routine; #line; #column; #children;
    constructor(token,pkg,path,routine,line,column,children) {
        if(token!==issuer) invalid();
        this.#pkg=pkg; this.#path=path; this.#routine=routine;
        this.#line=line; this.#column=column; this.#children=Object.freeze(children);
        Object.freeze(this);
    }
    get fileName() { return this.#path.slice(this.#path.lastIndexOf('/')+1); }
    get filePath() { return this.#path; }
    get line() { return this.#line; }
    get column() { return this.#column; }
    forward() { return this; }
    child(index) {
        if(!Number.isInteger(index)||index<0||index>0xffffffff||this.#children.length>=MAX_EXPANSION_DEPTH) invalid();
        return new Context(issuer,this.#pkg,this.#path,this.#routine,this.#line,this.#column,[...this.#children,index]);
    }
    #project(kind,label) {
        switch(kind) {
            case 'file': if(label!==undefined) invalid(); return [this.#path];
            case 'routine': if(label!==undefined||this.#routine===null) invalid(); return [this.#routine];
            case 'trace-site':
                if(label!==undefined||this.#routine===null) invalid();
                return [this.#path,this.#routine,this.#line,this.#column,this.#children];
            case 'trace-label':
                if(this.#routine===null||typeof label!=='string') invalid();
                return [this.#routine,label];
            default: invalid();
        }
    }
    // A caller may compare these exact bytes for value reuse. Inventory admission
    // still must run in each build with the current resolver-issued label site.
    dependency(kind,label) {
        return encodeSourceIdentity(kind,this.#pkg,this.#project(kind,label));
    }
    admit(registry,kind,site,label) {
        if(!(registry instanceof SourceIdentityRegistry)) invalid();
        return registry.admit(kind,this.#pkg,site,this.#project(kind,label));
    }
}

export class SourceIdentitySnapshot {
    #sites=new Map();
    constructor(source,packageId,logicalPath,entries) {
        if(!Array.isArray(entries)||entries.length>MAX_SITES) invalid();
        encodeSourceIdentity('file',packageId,[logicalPath]);
        const index=new SourceCoordinateIndex(source);
        const routines=new Set();
        for(const entry of entries) {
            if(!Array.isArray(entry)||entry.length!==3) invalid();
            const [site,offset,routine]=entry;
            if(site===null||typeof site!=='object'||this.#sites.has(site)) invalid();
            if(routine!==null&&!routines.has(routine)) {
                encodeSourceIdentity('routine',packageId,[routine]); routines.add(routine);
            }
            const [line,column]=index.at(offset);
            this.#sites.set(site,new Context(issuer,packageId,logicalPath,routine,line,column,[]));
        }
        Object.freeze(this);
    }
    context(site) {
        const context=this.#sites.get(site);
        if(context===undefined) invalid();
        return context;
    }
}
