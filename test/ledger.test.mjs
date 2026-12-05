// f4ir-verify: the round ledger against an independent reference on node:crypto (the README's recipe written again
// without the library): canonical JSON, leaf hashes, RFC 6962 roots and proofs, checkpoint hashes and Ed25519
// signatures, the anchor log; tampering refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as L from '../js/ledger.mjs';

const V = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'vectors', 'ledger.json'), 'utf8'));

// ---- reference ----
const canon = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`);
const sha = (...b) => { const h = crypto.createHash('sha256'); for (const x of b) h.update(x); return h.digest(); };
const leaf = (p) => sha(Buffer.from([0]), Buffer.from(canon(p), 'utf8')).toString('hex');
const k2 = (n) => 2 ** Math.ceil(Math.log2(n) - 1); // largest power of two below n
const mth = (ls) => (ls.length === 0 ? sha(Buffer.alloc(0)) : ls.length === 1 ? Buffer.from(ls[0], 'hex') : sha(Buffer.from([1]), mth(ls.slice(0, k2(ls.length))), mth(ls.slice(k2(ls.length)))));
const path_ = (m, ls) => { if (ls.length <= 1) return []; const k = k2(ls.length); return m < k ? [...path_(m, ls.slice(0, k)), mth(ls.slice(k)).toString('hex')] : [...path_(m - k, ls.slice(k)), mth(ls.slice(0, k)).toString('hex')]; };
const subproof = (m, ls, b) => { const n = ls.length; if (m === n) return b ? [] : [mth(ls).toString('hex')]; const k = k2(n); return m <= k ? [...subproof(m, ls.slice(0, k), b), mth(ls.slice(k)).toString('hex')] : [...subproof(m - k, ls.slice(k), false), mth(ls.slice(0, k)).toString('hex')]; };
const cpHash = (c) => sha(Buffer.from(canon({ v: c.v, log: c.log, seq: c.seq, size: c.size, root: c.root, prev: c.prev, time: c.time }))).toString('hex');
const pubKey = (hex) => crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(hex, 'hex')]), format: 'der', type: 'spki' });

const leaves = V.leaves.map((x) => x.leaf);

test('canonical JSON and leaf hashes match the reference', () => {
  for (const c of V.canonical) { assert.equal(L.canonical(c.value), c.canonical); assert.equal(canon(c.value), c.canonical); }
  V.proofs.forEach((p, i) => { assert.equal(leaf(p), leaves[i]); assert.equal(L.leafHash(p), leaves[i]); });
});

test('RFC 6962: the test-vector roots, and every root of the vectors', () => {
  const rfc = ['', '00', '10', '2021', '3031', '40414243', '5051525354555657', '606162636465666768696a6b6c6d6e6f'].map((h) => sha(Buffer.from([0]), Buffer.from(h, 'hex')).toString('hex'));
  assert.equal(L.rootHex(rfc), '5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328');
  assert.equal(L.rootHex([]), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  V.roots.forEach((r, i) => { assert.equal(mth(leaves.slice(0, i + 1)).toString('hex'), r); assert.equal(L.rootHex(leaves, i + 1), r); });
});

test('inclusion proofs: the reference path, accepted; another leaf, a changed hash or root refused', () => {
  for (const { m, n, path: p } of V.inclusion) {
    assert.deepEqual(path_(m, leaves.slice(0, n)), p);
    assert.deepEqual(L.inclusionProof(leaves, m, n), p);
    assert.ok(L.verifyInclusion(leaves[m], m, n, p, V.roots[n - 1]));
    if (n > 1) assert.ok(!L.verifyInclusion(leaves[(m + 1) % n], m, n, p, V.roots[n - 1]));
    assert.ok(!L.verifyInclusion(leaves[m], m, n, p, '00'.repeat(32)));
    if (p.length) { const bad = p.slice(); bad[0] = 'ff'.repeat(32); assert.ok(!L.verifyInclusion(leaves[m], m, n, bad, V.roots[n - 1])); }
  }
});

test('consistency proofs: the reference proof, accepted; a rewritten old tree refused', () => {
  for (const { m, n, path: p } of V.consistency) {
    assert.deepEqual(m === n ? [] : subproof(m, leaves.slice(0, n), true), p);
    assert.ok(L.verifyConsistency(m, n, V.roots[m - 1], V.roots[n - 1], p));
    if (m < n) { const forged = leaves.slice(); forged[0] = 'ab'.repeat(32); assert.ok(!L.verifyConsistency(m, n, mth(forged.slice(0, m)).toString('hex'), V.roots[n - 1], p)); }
  }
});

test('checkpoints: hash, chain and Ed25519 signature (node:crypto, and WebCrypto where the runtime has it)', async () => {
  let prev = '0'.repeat(64);
  for (const { checkpoint: c, hash } of V.checkpoints) {
    assert.equal(cpHash(c), hash); assert.equal(L.checkpointHash(c), hash);
    assert.equal(c.prev, prev); prev = hash;
    assert.equal(c.root, V.roots[c.size - 1]);
    const body = Buffer.from(L.checkpointBody(c));
    assert.ok(crypto.verify(null, body, pubKey(V.key), Buffer.from(c.sig, 'hex')));
    assert.ok(!crypto.verify(null, Buffer.from(L.checkpointBody({ ...c, size: c.size - 1 })), pubKey(V.key), Buffer.from(c.sig, 'hex')));
    let web = null;
    try { web = await L.verifyCheckpointSignature(c, V.key); } catch { /* no Ed25519 in this runtime's WebCrypto (Node 18) */ }
    if (web !== null) { assert.equal(web, true); assert.equal(await L.verifyCheckpointSignature({ ...c, time: c.time + 1 }, V.key), false); }
  }
});

test('the anchor event: its topic is the event signature, its log decodes, a foreign event is refused', () => {
  const a = L.parseAnchorLog(V.anchor_log.log);
  assert.deepEqual([a.seq, a.checkpoint, a.size, a.block], [V.anchor_log.seq, V.anchor_log.checkpoint, V.anchor_log.size, V.anchor_log.block]);
  assert.equal(a.checkpoint, V.checkpoints[2].hash);
  assert.equal(L.parseAnchorLog({ ...V.anchor_log.log, topics: ['0x' + '00'.repeat(32), V.anchor_log.log.topics[1]] }), null);
  assert.equal(L.ANCHOR_EVENT, 'Anchored(uint64,bytes32,uint64)');
});

test('fetchAnchor asks the chain with eth_getLogs and keeps only the contract\'s own log', async () => {
  let asked;
  const fake = async (url, init) => { asked = JSON.parse(init.body); return { json: async () => ({ result: [{ ...V.anchor_log.log, address: '0x0000000000000000000000000000000000000bad' }, V.anchor_log.log] }) }; };
  const got = await L.fetchAnchor('https://rpc.example', V.anchor_log.log.address, 3, 500, { fetch: fake });
  assert.equal(asked.method, 'eth_getLogs');
  assert.deepEqual(asked.params[0].topics, [L.ANCHOR_TOPIC, '0x' + '3'.padStart(64, '0')]);
  assert.equal(asked.params[0].fromBlock, '0x1f4');
  assert.equal(got.checkpoint, V.anchor_log.checkpoint);
  assert.equal(await L.fetchAnchor('https://rpc.example', '0x0000000000000000000000000000000000000001', 3, 500, { fetch: fake }), null);
});
