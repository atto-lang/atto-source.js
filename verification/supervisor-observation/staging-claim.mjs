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
