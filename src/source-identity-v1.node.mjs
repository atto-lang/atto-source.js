// Compiler-host only. Inputs must already be resolved by the compiler.
import { createHash } from 'node:crypto';

export const MAX_PREIMAGE_BYTES = 1 << 20;
const schemas = new Map([
    ['named','s'], ['named-ns','ss'], ['file','f'], ['routine','s'], ['type','s'],
    ['trace-site','fsccp'], ['trace-site-explicit','sufccp'], ['trace-label','ss'],
    ['trace-label-explicit','ss'], ['trace-label-file','sus'],
]);
function invalid() { throw new RangeError('invalid source identity field or budget'); }
function text(value) {
    if (typeof value !== 'string' || !value.length || value.length > MAX_PREIMAGE_BYTES || !value.isWellFormed()) invalid();
    const result = Buffer.from(value, 'utf8');
    if (result.length > MAX_PREIMAGE_BYTES) invalid();
    return result;
}
function path(value) {
    const bytes = text(value);
    if (value.includes('\\') || value.includes('\0') || /^[A-Za-z]:/.test(value) ||
        value.split('/').some(c => c === '' || c === '.' || c === '..')) invalid();
    return bytes;
}
function u32(n, minimum = 0) {
    if (!Number.isInteger(n) || n < minimum || n > 0xffffffff) invalid();
    const bytes = Buffer.alloc(4); bytes.writeUInt32BE(n); return bytes;
}
export class SourceUuid {
    #bytes;
    constructor(bytes) {
        if (!(bytes instanceof Uint8Array) || bytes.length !== 16) invalid();
        this.#bytes = Buffer.from(bytes);
        Object.freeze(this);
    }
    bytes() { return Buffer.from(this.#bytes); }
    toString() {
        const hex = this.#bytes.toString('hex');
        return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    }
    static field(value) {
        if (typeof value !== 'object' || value === null || !(#bytes in value)) invalid();
        return Buffer.from(value.#bytes);
    }
}
export function encodeSourceIdentity(domain, packageId, fields) {
    const schema = schemas.get(domain);
    if (schema === undefined || !Array.isArray(fields) || fields.length !== schema.length) invalid();
    const chunks = [Buffer.from('atto.source-id.v1\0','ascii')];
    let used = chunks[0].length;
    function frame(bytes) {
        if (bytes.length > MAX_PREIMAGE_BYTES - used - 4) invalid();
        chunks.push(u32(bytes.length), bytes); used += 4 + bytes.length;
    }
    frame(text(domain)); frame(text(packageId));
    for (let i=0;i<schema.length;i++) {
        const value = fields[i];
        switch (schema[i]) {
            case 's': frame(text(value)); break;
            case 'f': frame(path(value)); break;
            case 'u': frame(SourceUuid.field(value)); break;
            case 'c': frame(u32(value,1)); break;
            case 'p': {
                if (!Array.isArray(value) || value.length > MAX_PREIMAGE_BYTES / 4 ||
                    value.length * 4 > MAX_PREIMAGE_BYTES - used - 4) invalid();
                const bytes = Buffer.alloc(value.length * 4);
                for (let j=0;j<value.length;j++) {
                    const n=value[j];
                    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) invalid();
                    bytes.writeUInt32BE(n,j*4);
                }
                frame(bytes); break;
            }
        }
    }
    return Buffer.concat(chunks,used);
}
export function generateSourceIdentity(domain, packageId, fields) {
    const bytes = createHash('sha256').update(encodeSourceIdentity(domain,packageId,fields)).digest().subarray(0,16);
    bytes[6] = (bytes[6] & 15) | 128;
    bytes[8] = (bytes[8] & 63) | 128;
    return new SourceUuid(bytes);
}
