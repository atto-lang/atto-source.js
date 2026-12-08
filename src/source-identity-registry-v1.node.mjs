// Build-local compiler-host inventory. Site tokens must be resolver-issued.
import { createHash } from 'node:crypto';
import { MAX_PREIMAGE_BYTES, SourceUuid, encodeSourceIdentity } from './source-identity-v1.node.mjs';

const labeled = new Set(['trace-label', 'trace-label-explicit', 'trace-label-file']);
function invalid() { throw new RangeError('invalid source identity inventory input or budget'); }
export class SourceIdentityRegistry {
    #entries = new Map();
    #bytes = 0;
    #maxEntries;
    #maxBytes;
    constructor(maxEntries, maxBytes) {
        if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 ||
            !Number.isSafeInteger(maxBytes) || maxBytes < 1) invalid();
        this.#maxEntries = maxEntries;
        this.#maxBytes = maxBytes;
    }
    get size() { return this.#entries.size; }
    get retainedPayloadBytes() { return this.#bytes; }
    admit(domain, packageId, site, fields) {
        const hasSite = labeled.has(domain);
        if (hasSite) {
            if (typeof site !== 'string' || !site.length || site.length > MAX_PREIMAGE_BYTES || !site.isWellFormed()) invalid();
        } else if (site !== null) invalid();
        const siteBytes = hasSite ? Buffer.byteLength(site, 'utf8') : 0;
        if (siteBytes > MAX_PREIMAGE_BYTES) invalid();
        // Encode once: the registry and the canonical digest use identical bytes.
        const preimage = encodeSourceIdentity(domain, packageId, fields);
        const digest = createHash('sha256').update(preimage).digest().subarray(0, 16);
        digest[6] = (digest[6] & 15) | 128;
        digest[8] = (digest[8] & 63) | 128;
        const id = new SourceUuid(digest), key = id.toString();
        const old = this.#entries.get(key);
        if (old !== undefined) {
            if (!old.preimage.equals(preimage)) throw new RangeError('source identity UUID collision');
            if (old.site !== site) throw new RangeError('duplicate labeled trace declaration');
            return id;
        }
        const available = this.#maxBytes - this.#bytes;
        if (this.#entries.size >= this.#maxEntries || preimage.length > available ||
            siteBytes > available - preimage.length) invalid();
        const cost = preimage.length + siteBytes;
        this.#entries.set(key, { preimage, site });
        this.#bytes += cost;
        return id;
    }
}
