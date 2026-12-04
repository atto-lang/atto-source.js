// Compiler-host index for offsets in one immutable UTF-16 source snapshot.
export const MAX_SOURCE_UNITS = 1 << 22;
function invalid() { throw new RangeError('invalid source snapshot or offset'); }
function rank(values, value) {
    let low=0, high=values.length;
    while(low<high) {
        const mid=low+Math.floor((high-low)/2);
        if(values[mid]<value) low=mid+1; else high=mid;
    }
    return low;
}
export class SourceCoordinateIndex {
    #source;
    #lines=[0];
    #pairs=[];
    constructor(source) {
        if(typeof source!=='string' || source.length>MAX_SOURCE_UNITS || !source.isWellFormed()) invalid();
        this.#source=source;
        for(let i=0;i<source.length;) {
            const c=source.charCodeAt(i++);
            if(c===13) {
                if(source.charCodeAt(i++)!==10) invalid();
                this.#lines.push(i);
            } else if(c===10) this.#lines.push(i);
            else if(c>=0xd800 && c<=0xdbff) { this.#pairs.push(i-1); i++; }
        }
    }
    at(offset) {
        const source=this.#source;
        if(!Number.isInteger(offset)||offset<0||offset>source.length) invalid();
        const c=source.charCodeAt(offset);
        if((c>=0xdc00&&c<=0xdfff)||(c===10&&source.charCodeAt(offset-1)===13)) invalid();
        const line=rank(this.#lines,offset+1)-1, start=this.#lines[line];
        return [line+1,offset-start-(rank(this.#pairs,offset)-rank(this.#pairs,start))+1];
    }
}
