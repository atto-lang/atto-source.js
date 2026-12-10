import assert from 'node:assert/strict';

// Host reference only. The caller must authenticate retirement receipts and
// the runtime must retain physical resources until cleanup actually succeeds.
const MAX_EPISODE = (1n << 63n) - 1n;
const Phase = Object.freeze({ UNCLAIMED: 0, RESERVING: 1, STAGED: 2, DISCARDING: 3, CLOSED: 4 });
// Module-private registry state; only the claim transition replaces a view.
const publicationViews = new WeakMap();
// Reservation identity owns issuance and cleanup fencing; no strong retention.
const reservationIssuance = new WeakMap();
function reservation(episode) {
    if (typeof episode !== 'bigint' || episode <= 0n || episode > MAX_EPISODE) throw new RangeError('invalid reservation episode');
    const token = Object.freeze({});
    reservationIssuance.set(token, { episode, state: 0 });
    return token;
}
function fenceCleanup(token) {
    const record = reservationIssuance.get(token);
    if (!record || record.state === 3) return false;
    if (record.state !== 4) record.state = 2;
    return true;
}
function confirmCleanupReleased(token) {
    const record = reservationIssuance.get(token);
    if (!record || record.state !== 2) return false;
    record.state = 4;
    return true;
}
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
        const issuance = reservationIssuance.get(owned);
        if (this.#phase !== Phase.RESERVING || !issuance || issuance.state !== 0 || issuance.episode !== this.#episode) return false;
        issuance.state = 1;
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
        const record = reservationIssuance.get(owned);
        if (record.state !== 1) return null;
        record.state = 2;
        // Retain identity until physical release is confirmed.
        this.#phase = Phase.DISCARDING;
        return owned;
    }
    ownsStaged(expected, owned) {
        return expected === this.#episode && this.#phase === Phase.STAGED
            && owned != null && owned === this.#reservation && reservationIssuance.get(owned).state === 1;
    }
    commitPublication(expected, owned, registry, before, after) {
        if (!this.ownsStaged(expected, owned) || !publicationViews.has(registry)
                || before == null || after == null || before === after
                || publicationViews.get(registry) !== before) return false;
        publicationViews.set(registry, after);
        reservationIssuance.get(owned).state = 3;
        this.#reservation = undefined;
        this.#phase = Phase.CLOSED;
        return true;
    }
    finishDiscard() {
        return this.#phase === Phase.DISCARDING && this.reconcileReleased(this.#episode);
    }
    reconcileReleased(expected) {
        if (expected !== this.#episode || (this.#phase !== Phase.STAGED && this.#phase !== Phase.DISCARDING)
                || reservationIssuance.get(this.#reservation)?.state !== 4) return false;
        this.#reservation = undefined;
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
    const token = reservation(17n);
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
            case 7: if (claim.phase() === Phase.DISCARDING) assert(confirmCleanupReleased(token)); ok = claim.finishDiscard(); break;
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
    const token = reservation(episode);
    assert.equal(claim.finishReservation(undefined), false);
    assert.equal(claim.finishReservation(token), true);
    assert.equal(claim.takeForDiscard(episode - 1n), null);
    assert.equal(claim.takeForDiscard(episode), token);
    assert(confirmCleanupReleased(token));
    assert.equal(claim.finishDiscard(), true);
    assert.equal(claim.begin(episode), false);
}
console.log(`PASS COHORT_STAGING_TRACES histories=32768 transitions=163840 accepted=${accepted} denied=${denied}`);
console.log('PASS EXACT_EPISODE_BOUNDARY invalid=6 valid=3');

// Single-agent host reference: no callbacks or await inside publication.
// Private prepared metadata prevents fabricated handles. Actual runtime
// resource identity and cross-worker synchronization are not established here.
class OwnedPublication {
    #prepared = new WeakMap();
    constructor() { publicationViews.set(this, Object.freeze([0, 0])); }
    snapshot() { return publicationViews.get(this); }
    prepare(episode, claim, token, replacements) {
        if (!claim.ownsStaged(episode, token)) throw new Error('no staged ownership');
        const before = this.snapshot();
        if (before[0] !== 0 || before[1] !== 0) throw new Error('not retired');
        if (replacements.length !== 2 || replacements[0] <= 0 || replacements[1] <= 0
                || replacements[0] === replacements[1]) throw new Error('invalid roster');
        const handle = Object.freeze({});
        this.#prepared.set(handle, { episode, claim, token, before,
            after: Object.freeze([...replacements]) });
        return handle;
    }
    commit(handle, episode, claim) {
        const p = this.#prepared.get(handle);
        if (!p || p.episode !== episode || p.claim !== claim) return false;
        return claim.commitPublication(episode, p.token, this, p.before, p.after);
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
    const tokens = episodes.map(reservation);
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
                if (expected) assert(confirmCleanupReleased(tokens[slot]));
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
    const token = reservation(17n), claim = staged(17n, token);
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

// Both possible single-agent orderings of competing registry publication.
for (const winner of [0, 1]) {
    const registries = [new OwnedPublication(), new OwnedPublication()];
    const before = registries.map(registry => registry.snapshot());
    const token = reservation(17n), claim = staged(17n, token);
    const handles = registries.map(registry => registry.prepare(17n, claim, token, [1, 2]));
    const retry = registries[0].prepare(17n, claim, token, [1, 2]);
    assert(registries[winner].commit(handles[winner], 17n, claim));
    assert.equal(registries[1-winner].commit(handles[1-winner], 17n, claim), false);
    assert.deepEqual(registries[winner].snapshot(), [1, 2]);
    assert.equal(registries[1-winner].snapshot(), before[1-winner]);
    assert.equal(registries[0].commit(retry, 17n, claim), false);
    assert.equal(claim.takeForDiscard(17n), null);
    assert.equal(claim.phase(), Phase.CLOSED);
}
{
    const registry = new OwnedPublication(), before = registry.snapshot(), after = Object.freeze([1, 2]);
    const token = reservation(17n), claim = staged(17n, token);
    assert.equal(claim.commitPublication(18n, token, registry, before, after), false);
    assert.equal(claim.commitPublication(17n, {}, registry, before, after), false);
    assert.equal(claim.commitPublication(17n, token, registry, before, before), false);
    assert.equal(claim.commitPublication(17n, token, registry, after, before), false);
    assert.equal(claim.commitPublication(17n, token, registry, before, null), false);
    assert.equal(registry.snapshot(), before);
    assert(claim.ownsStaged(17n, token));
    assert.equal(claim.takeForDiscard(17n), token);
    assert(confirmCleanupReleased(token));
    assert(claim.finishDiscard());
}
console.log('PASS SHARED_CLAIM_PUBLICATION orderings=2 denied_transitions=5');

// All possible first-winner choices, then denial before/after disposal or publication.
let duplicateDenials = 0, wrongEpisodes = 0;
for (let round = 0; round < 256; ++round) {
    const episode = 9007199254740993n, token = reservation(episode);
    const wrong = new StagingClaim(episode + 1n);
    assert(wrong.begin(episode + 1n));
    assert.equal(wrong.finishReservation(token), false); ++wrongEpisodes;
    assert(wrong.failReservation());
    const claims = Array.from({length: 8}, () => new StagingClaim(episode));
    for (const claim of claims) assert(claim.begin(episode));
    const winner = round % 8;
    for (let step = 0; step < 8; ++step) {
        const index = (winner + step) % 8, claim = claims[index];
        assert.equal(claim.finishReservation(token), step === 0);
        if (step !== 0) { ++duplicateDenials; assert(claim.failReservation()); }
    }
    const claim = claims[winner];
    function denyReissue() {
        const retry = new StagingClaim(episode);
        assert(retry.begin(episode));
        assert.equal(retry.finishReservation(token), false); ++duplicateDenials;
        assert(retry.failReservation());
    }
    denyReissue();
    if (round % 2 === 0) {
        const registry = new OwnedPublication();
        const handle = registry.prepare(episode, claim, token, [1, 2]);
        assert(registry.commit(handle, episode, claim));
    } else {
        assert.equal(claim.takeForDiscard(episode), token);
        denyReissue();
        assert(confirmCleanupReleased(token));
    assert(claim.finishDiscard());
    }
    denyReissue();
    assert.equal(claim.phase(), Phase.CLOSED);
}
assert.equal(duplicateDenials, 2432);
assert.equal(wrongEpisodes, 256);
console.log('PASS UNIQUE_RESERVATION histories=256 competitors=2048 winners=256 losers=1792 wrong_episode=256 replay_denials=640');

// Single-agent linearization orders corresponding to Java's cleanup races.
for (let round = 0; round < 256; ++round) {
    const episode = 9007199254740993n, token = reservation(episode);
    const claim = staged(episode, token), registry = new OwnedPublication(), before = registry.snapshot();
    const prepared = registry.prepare(episode, claim, token, [1, 2]);
    const published = round % 2 === 0;
    if (published) {
        assert(registry.commit(prepared, episode, claim));
        assert.equal(fenceCleanup(token), false);
    } else {
        assert(fenceCleanup(token));
        assert.equal(registry.commit(prepared, episode, claim), false);
    }
    assert.equal(registry.snapshot() === before, !published);
    assert.equal(claim.ownsStaged(episode, token), false);
    assert.equal(registry.commit(prepared, episode, claim), false);
    assert.equal(claim.takeForDiscard(episode), null);
    const retry = new StagingClaim(episode);
    assert(retry.begin(episode)); assert.equal(retry.finishReservation(token), false);
    assert.equal(fenceCleanup(token), !published);
}
for (let round = 0; round < 256; ++round) {
    const episode = 9007199254740993n, token = reservation(episode), claim = new StagingClaim(episode);
    assert(claim.begin(episode));
    if (round % 2 === 0) { assert(claim.finishReservation(token)); assert(fenceCleanup(token)); }
    else { assert(fenceCleanup(token)); assert.equal(claim.finishReservation(token), false); }
    assert.equal(claim.ownsStaged(episode, token), false);
    assert.throws(() => new OwnedPublication().prepare(episode, claim, token, [1, 2]));
    const retry = new StagingClaim(episode);
    assert(retry.begin(episode)); assert.equal(retry.finishReservation(token), false);
}
for (let round = 0; round < 256; ++round) {
    const episode = 9007199254740993n, token = reservation(episode), claim = staged(episode, token);
    const registry = new OwnedPublication(), before = registry.snapshot();
    const prepared = registry.prepare(episode, claim, token, [1, 2]);
    if (round % 2 === 0) {
        assert(registry.commit(prepared, episode, claim));
        assert.equal(fenceCleanup(token), false);
    } else {
        assert.equal(claim.takeForDiscard(episode), token); assert(fenceCleanup(token));
        assert.equal(registry.commit(prepared, episode, claim), false);
        assert.equal(registry.snapshot(), before); assert(confirmCleanupReleased(token)); assert(claim.finishDiscard());
    }
}
console.log('PASS CLEANUP_FENCE publish_cleanup_orderings=256 issue_cleanup_orderings=256 forced_orderings=256');

for (let i=0; i<256; ++i) {
    const e=9007199254740993n, token=reservation(e);
    assert.equal(confirmCleanupReleased(token), false);
    const c=staged(e, token);
    assert.equal(confirmCleanupReleased(token), false);
    if (i%2===0) assert.equal(c.takeForDiscard(e), token); else assert(fenceCleanup(token));
    assert.equal(c.reconcileReleased(e), false); assert.equal(c.finishDiscard(), false);
    const before=c.phase(), foreign=reservation(e);
    assert(fenceCleanup(foreign)); assert(confirmCleanupReleased(foreign));
    assert.equal(c.reconcileReleased(e), false); assert.equal(c.phase(), before);
    assert(confirmCleanupReleased(token)); assert.equal(c.reconcileReleased(e+1n), false);
    assert(c.reconcileReleased(e)); assert.equal(c.reconcileReleased(e), false);
    assert.equal(c.phase(), Phase.CLOSED); assert(fenceCleanup(token));
    assert.equal(confirmCleanupReleased(token), false);
    const retry=new StagingClaim(e); assert(retry.begin(e)); assert.equal(retry.finishReservation(token),false);
    const live=reservation(e), p=staged(e,live), r=new OwnedPublication();
    assert(r.commit(r.prepare(e,p,live,[1,2]),e,p));
    assert.equal(fenceCleanup(live),false); assert.equal(confirmCleanupReleased(live),false);
    assert.equal(p.reconcileReleased(e),false);
}
console.log('PASS RELEASE_RECEIPT reconciliation_orderings=256 foreign_receipts=256 unconfirmed_rejections=256 published_rejections=256');
