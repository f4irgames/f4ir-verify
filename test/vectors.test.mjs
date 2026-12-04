// f4ir-verify: SHA-256, HMAC and the random numbers against known answers and an independent implementation on
// node:crypto; every test vector (made with the F4IR games' own server code) checked; tampered proofs refused with
// the reason; the hand evaluators of both poker games over every category.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sha256Hex, hmacSha256, hex } from '../js/sha256.mjs';
import { HmacRng as LibRng, shuffle as libShuffle, checkSeeds, hashSeed } from '../js/fair.mjs';
import { verifyProof, GAMES } from '../js/index.mjs';

// ---- an independent reference on node:crypto (the recipe in README.md, written again without the library) ----
class HmacRng {
  constructor(seed, client, nonce) { this.seed = seed; this.client = client; this.nonce = nonce; this.cursor = 0; this.words = []; }
  next32() {
    if (!this.words.length) {
      const d = crypto.createHmac('sha256', this.seed).update(`${this.client}:${this.nonce}:${this.cursor++}`).digest();
      for (let i = 0; i < 32; i += 4) this.words.push(d.readUInt32BE(i));
    }
    return this.words.shift();
  }
  int(n) { const limit = Math.floor(2 ** 32 / n) * n; let v; do v = this.next32(); while (v >= limit); return v % n; }
}
const shuffle = (items, rng) => { const a = items.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rng.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
// seed chain: L(k) = sha256(L(k-1)), commitment L(N); the round with nonce n uses L(N-1-n)
const chainLinks = (secret, length) => { const l = [secret]; for (let k = 1; k <= length; k++) l.push(sha(l[k - 1])); return l; };
const chainCommitment = (secret, length) => chainLinks(secret, length)[length];
const chainKey = (secret, n, length) => { const key = chainLinks(secret, length)[length - 1 - n]; return { key, hash: sha(key) }; };
import * as bjLib from '../js/games/blackjack.mjs';
import * as jobLib from '../js/games/jacksorbetter.mjs';
import * as holdLib from '../js/games/texasholdem.mjs';

const VEC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vectors');
const vectors = (name) => JSON.parse(fs.readFileSync(path.join(VEC, name + '.json'), 'utf8'));

test('verify: SHA-256 and HMAC-SHA256 give the known answers and match Node', () => {
  assert.equal(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'), '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  // RFC 4231 test case 2
  assert.equal(hex(hmacSha256('Jefe', 'what do ya want for nothing?')), '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  for (let i = 0; i < 300; i++) {
    const t = crypto.randomBytes(i).toString('latin1') + 'ü✓'.repeat(i % 3);
    const k = crypto.randomBytes(i % 90).toString('hex');
    assert.equal(sha256Hex(t), crypto.createHash('sha256').update(t).digest('hex'));
    assert.equal(hex(hmacSha256(k, t)), crypto.createHmac('sha256', k).update(t).digest('hex'), `key of ${k.length}`);
  }
});

test('verify: the random numbers and the shuffle match the recipe, number for number', () => {
  for (let k = 0; k < 40; k++) {
    const s = crypto.randomBytes(32).toString('hex'), c = k % 2 ? 'ü:client' : crypto.randomBytes(4).toString('hex'), n = k * 37;
    const a = new HmacRng(s, c, n), b = new LibRng(s, c, n);
    for (let i = 0; i < 200; i++) assert.equal(b.int(2 + (i % 400)), a.int(2 + (i % 400)));
    const deck = Array.from({ length: 312 }, (_, i) => i);
    assert.deepEqual(libShuffle(deck, new LibRng(s, c, n)), shuffle(deck, new HmacRng(s, c, n)));
  }
  const trace = [];
  new LibRng('k', 'c', 1, trace).int(37);
  assert.equal(trace[0].kind, 'block');
  assert.equal(trace[0].message, 'c:1:0');
  assert.equal(trace.at(-1).kind, 'int');
});

test('verify: seed checks, with seed chains made from the recipe', () => {
  const secret = crypto.randomBytes(32).toString('hex');
  const commit = chainCommitment(secret, 300);
  for (const n of [0, 1, 150, 299]) {
    const { key, hash } = chainKey(secret, n, 300);
    assert.deepEqual(checkSeeds({ server_seed: key, server_seed_hash: hash, nonce: n, chain: commit, chain_length: 300 }), { key_matches_hash: true, links_to_commitment: true, ok: true });
    assert.equal(checkSeeds({ server_seed: key, server_seed_hash: hash, nonce: n + 1, chain: commit, chain_length: 300 }).ok, false, 'another nonce');
  }
  const s = crypto.randomBytes(32).toString('hex');
  assert.deepEqual(checkSeeds({ server_seed: s, server_seed_hash: hashSeed(s), nonce: 3 }), { key_matches_hash: true, links_to_commitment: null, ok: true });
  assert.equal(checkSeeds({ server_seed: s.toUpperCase(), server_seed_hash: hashSeed(s), nonce: 3 }).ok, false);
});

test('verify: every test vector of the seven table games checks out', () => {
  for (const game of Object.keys(GAMES)) {
    const list = vectors(game);
    assert.ok(list.length >= 200, `${game}: vectors`);
    for (const p of list) {
      const v = verifyProof(p);
      assert.ok(v.ok, `${game} ${p.proof}: ${JSON.stringify(v.checks)} ${JSON.stringify(v.differences.slice(0, 2))} ${v.error || ''}`);
    }
  }
  // shoes laid out by hand (ten-card charlie, split aces, a dealer blackjack against a double, insurance, suited trips)
  for (const x of vectors('blackjack-shoes')) {
    const c = bjLib.recompute({ input: { bets: x.bets, actions: x.actions } }, { shoe: x.shoe });
    assert.deepEqual(bjLib.compare(x.recorded, c), [], JSON.stringify(x.actions));
  }
});

test('verify: a tampered proof fails, and says where', () => {
  const pick = (game) => structuredClone(vectors(game)[3]);
  // the recorded win changed
  const a = pick('baccarat');
  a.recorded.win += 100;
  let v = verifyProof(a);
  assert.equal(v.ok, false);
  assert.equal(v.checks.outcome_matches, false);
  assert.equal(v.checks.key_matches_hash, true);
  assert.ok(v.differences.some((d) => d.what === 'win'));
  // the number changed (roulette)
  const r = pick('roulette');
  r.recorded.number = (r.recorded.number + 1) % 37;
  assert.ok(verifyProof(r).differences.some((d) => d.what === 'number'));
  // another key than the one committed
  const b = pick('blackjack');
  b.fair.server_seed = crypto.randomBytes(32).toString('hex');
  v = verifyProof(b);
  assert.equal(v.checks.key_matches_hash, false);
  assert.equal(v.ok, false);
  // a seed still in use: nothing to check yet
  const c = pick('craps');
  c.fair.server_seed = null;
  v = verifyProof(c);
  assert.equal(v.ok, false);
  assert.match(v.error, /seed in use/);
  // a decision the rules do not allow
  const h = pick('texasholdem');
  h.input.actions = ['fold'];
  assert.match(verifyProof(h).error, /not possible on the preflop/);
  // an unknown game
  assert.match(verifyProof({ game: 'nope', fair: {} }).error, /no rules/);
});

test('verify: both poker evaluators over every category', () => {
  const e = vectors('evaluators');
  const cats = new Set();
  for (const x of e.jacksorbetter) { assert.equal(jobLib.evaluate(x.cards), x.hand, JSON.stringify(x.cards)); cats.add(x.hand); }
  assert.equal(cats.size, 10, 'Jacks or Better: all ten results');
  const hc = new Set();
  for (const x of e.texasholdem) { assert.equal(holdLib.best(x.cards), x.value, JSON.stringify(x.cards)); hc.add(holdLib.category(x.value)); }
  assert.equal(hc.size, 10, "Hold'em: all ten categories");
});
