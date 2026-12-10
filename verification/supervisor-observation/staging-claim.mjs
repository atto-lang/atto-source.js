import assert from 'node:assert/strict';

// Host reference only. The caller must authenticate retirement receipts and
// the runtime must retain physical resources until cleanup actually succeeds.
const MAX_EPISODE = (1n << 63n) - 1n;
const Phase = Object.freeze({ UNCLAIMED: 0, RESERVING: 1, STAGED: 2, DISCARDING: 3, CLOSED: 4 });
class StagingClaim {
    #episode;
    #phase = Phase.UNCLAIMED;
    #reservation;
    constructor(episode) {
        if (typeof episode !== 'bigint' || episode <= 0n || episode > MAX_EPISODE) throw new RangeError('invalid episode');
        this.#episode = episode;
    }
    phase() { return this.#phase; }
    begin(expected) {
        if (expected !== this.#episode || this.#phase !== Phase.UNCLAIMED) return false;
        this.#phase = Phase.RESERVING;
        return true;
    }
    finishReservation(owned) {
        if (this.#phase !== Phase.RESERVING || owned == null) return false;
        this.#reservation = owned;
        this.#phase = Phase.STAGED;
        return true;
    }
    failReservation() {
        if (this.#phase !== Phase.RESERVING) return false;
        this.#phase = Phase.CLOSED;
        return true;
    }
    takeForDiscard(expected) {
        if (expected !== this.#episode || this.#phase !== Phase.STAGED) return null;
        const owned = this.#reservation;
        this.#reservation = undefined;
        this.#phase = Phase.DISCARDING;
        return owned;
    }
    ownsStaged(expected, owned) {
        return expected === this.#episode && this.#phase === Phase.STAGED
            && owned != null && owned === this.#reservation;
    }
    finishPublished() {
        this.#reservation = undefined;
        this.#phase = Phase.CLOSED;
    }
    finishDiscard() {
        if (this.#phase !== Phase.DISCARDING) return false;
        this.#phase = Phase.CLOSED;
        return true;
    }
}

// Independent finite transition oracle; -1 denotes no state change.
const table = [
    [ 1,-1,-1,-1,-1,-1,-1,-1 ],
    [-1,-1, 2,-1, 4,-1,-1,-1 ],
    [-1,-1,-1,-1,-1, 3,-1,-1 ],
    [-1,-1,-1,-1,-1,-1,-1, 4 ],
    [-1,-1,-1,-1,-1,-1,-1,-1 ],
];
let accepted = 0, denied = 0;
for (let history = 0; history < 32768; ++history) {
    const claim = new StagingClaim(17n);
    const token = Object.freeze({});
    let state = 0, encoded = history;
    for (let i = 0; i < 5; ++i) {
        const op = encoded & 7; encoded >>>= 3;
        let ok;
        switch (op) {
            case 0: ok = claim.begin(17n); break;
            case 1: ok = claim.begin(18n); break;
            case 2: ok = claim.finishReservation(token); break;
            case 3: ok = claim.finishReservation(null); break;
            case 4: ok = claim.failReservation(); break;
            case 5: { const owned = claim.takeForDiscard(17n); assert(owned === null || owned === token); ok = owned !== null; break; }
            case 6: ok = claim.takeForDiscard(18n) !== null; break;
            case 7: ok = claim.finishDiscard(); break;
        }
        const next = table[state][op];
        assert.equal(ok, next >= 0);
        if (ok) { state = next; ++accepted; } else ++denied;
        assert.equal(claim.phase(), state);
    }
}
assert.equal(accepted, 23417);
assert.equal(denied, 140423);
// In particular, Number conversion must not alias adjacent i64 episodes.
for (const bad of [0n, -1n, MAX_EPISODE + 1n, 17, '17', null]) assert.throws(() => new StagingClaim(bad), RangeError);
for (const episode of [1n, (1n << 53n) + 1n, MAX_EPISODE]) {
    const claim = new StagingClaim(episode);
    assert.equal(claim.begin(Number(episode)), false);
    assert.equal(claim.begin(episode - 1n), false);
    assert.equal(claim.begin(episode), true);
    const token = Object.freeze({});
    assert.equal(claim.finishReservation(undefined), false);
    assert.equal(claim.finishReservation(token), true);
    assert.equal(claim.takeForDiscard(episode - 1n), null);
    assert.equal(claim.takeForDiscard(episode), token);
    assert.equal(claim.finishDiscard(), true);
    assert.equal(claim.begin(episode), false);
}
console.log(`PASS COHORT_STAGING_TRACES histories=32768 transitions=163840 accepted=${accepted} denied=${denied}`);
console.log('PASS EXACT_EPISODE_BOUNDARY invalid=6 valid=3');

// Single-agent host reference: no callbacks or await inside publication.
// Private prepared metadata prevents fabricated handles. Actual runtime
// resource identity and cross-worker synchronization are not established here.
class OwnedPublication {
    #view = Object.freeze([0, 0]);
    #prepared = new WeakMap();
    snapshot() { return this.#view; }
    prepare(episode, claim, token, replacements) {
        if (!claim.ownsStaged(episode, token)) throw new Error('no staged ownership');
        if (this.#view[0] !== 0 || this.#view[1] !== 0) throw new Error('not retired');
        if (replacements.length !== 2 || replacements[0] <= 0 || replacements[1] <= 0
                || replacements[0] === replacements[1]) throw new Error('invalid roster');
        const handle = Object.freeze({});
        this.#prepared.set(handle, { episode, claim, token, before: this.#view,
            after: Object.freeze([...replacements]) });
        return handle;
    }
    commit(handle, episode, claim) {
        const p = this.#prepared.get(handle);
        if (!p || p.episode !== episode || p.claim !== claim) return false;
        if (!claim.ownsStaged(episode, p.token) || this.#view !== p.before) return false;
        this.#view = p.after;
        claim.finishPublished();
        return true;
    }
}
function staged(episode, token) {
    const claim = new StagingClaim(episode);
    assert(claim.begin(episode));
    assert(claim.finishReservation(token));
    return claim;
}
let ownershipAccepted = 0, ownershipDenied = 0;
for (let history = 0; history < 32768; ++history) {
    const registry = new OwnedPublication();
    const oldView = registry.snapshot();
    const episodes = [9007199254740993n, 9007199254740994n];
    const tokens = [Object.freeze({}), Object.freeze({})];
    const claims = episodes.map((episode, i) => staged(episode, tokens[i]));
    const handles = claims.map((claim, i) => registry.prepare(episodes[i], claim, tokens[i], [i * 2 + 1, i * 2 + 2]));
    let phases = [2, 2], winner = -1, encoded = history;
    for (let step = 0; step < 5; ++step) {
        const op = encoded & 7; encoded >>>= 3;
        let actual, expected = false;
        if (op < 6) {
            const slot = Math.floor(op / 3), action = op % 3;
            const claim = claims[slot], episode = episodes[slot];
            if (action === 0) {
                expected = phases[slot] === 2 && winner === -1;
                if (expected) { phases[slot] = 4; winner = slot; }
                actual = registry.commit(handles[slot], episode, claim);
            } else if (action === 1) {
                expected = phases[slot] === 2;
                if (expected) phases[slot] = 3;
                const owned = claim.takeForDiscard(episode);
                assert(owned === null || owned === tokens[slot]);
                actual = owned !== null;
            } else {
                expected = phases[slot] === 3;
                if (expected) phases[slot] = 4;
                actual = claim.finishDiscard();
            }
        } else if (op === 6) actual = registry.commit(handles[0], episodes[0], claims[1]);
        else actual = registry.commit(handles[0], episodes[1], claims[0]);
        assert.equal(actual, expected);
        if (actual) ++ownershipAccepted; else ++ownershipDenied;
        assert.deepEqual(claims.map(claim => claim.phase()), phases);
        assert.deepEqual(registry.snapshot(), winner === -1 ? [0, 0] : [winner * 2 + 1, winner * 2 + 2]);
        assert.deepEqual(oldView, [0, 0]);
    }
}
{
    const registry = new OwnedPublication(), foreign = new OwnedPublication();
    const token = Object.freeze({}), claim = staged(17n, token);
    assert.throws(() => registry.prepare(17n, claim, Object.freeze({}), [1, 2]));
    const input = [1, 2], handle = registry.prepare(17n, claim, token, input);
    input[0] = 99;
    assert.equal(foreign.commit(handle, 17n, claim), false);
    assert.equal(registry.commit(Object.freeze({}), 17n, claim), false);
    assert(registry.commit(handle, 17n, claim));
    assert.deepEqual(registry.snapshot(), [1, 2]);
    assert.equal(claim.takeForDiscard(17n), null);
}
console.log(`PASS OWNED_PUBLICATION_TRACES histories=32768 transitions=163840 accepted=${ownershipAccepted} denied=${ownershipDenied}`);
