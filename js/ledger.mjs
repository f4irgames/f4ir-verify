// f4ir-verify: the round ledger. Every published round proof is a leaf of an append-only Merkle tree, built exactly as
// Certificate Transparency builds its logs (RFC 6962 / RFC 9162 section 2.1), so standard tooling can check it too:
//
//   leaf data   = the proof as canonical JSON (keys sorted, no spaces)       leafHash = SHA-256(0x00 || leaf data)
//   node        = SHA-256(0x01 || left || right)                                 root over leaves [0, n)
//
// Every hour the casino signs a checkpoint (tree size, root, the checkpoint before) with its Ed25519 key; every six
// hours the newest checkpoint's hash is written to a small contract on Arbitrum. With these functions anyone can check
// that a round is in a checkpoint (inclusion proof), that a later checkpoint only added rounds to an earlier one
// (consistency proof), and that a checkpoint is the one anchored on chain.
import { sha256, hex } from './sha256.mjs';

const fromHex = (h) => { const s = String(h).replace(/^0x/, ''); const out = new Uint8Array(s.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16); return out; };
const cat = (...parts) => { const n = parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const enc = new TextEncoder();

/** Canonical JSON: object keys sorted at every level, no whitespace (the bytes a leaf hashes). */
export function canonical(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
}
/** The leaf hash of a public round proof (hex). */
export const leafHash = (proof) => hex(sha256(cat(Uint8Array.of(0), enc.encode(canonical(proof)))));
const nodeHash = (l, r) => sha256(cat(Uint8Array.of(1), l, r));
/** the largest power of two smaller than n (n > 1) */
const split = (n) => { let k = 1; while (k * 2 < n) k *= 2; return k; };

/** Merkle tree hash of leaf hashes [lo, hi) (hex in, Uint8Array out). The empty tree is SHA-256 of nothing. */
export function treeRoot(leaves, lo = 0, hi = leaves.length) {
  const n = hi - lo;
  if (n === 0) return sha256(new Uint8Array(0));
  if (n === 1) return fromHex(leaves[lo]);
  const k = split(n);
  return nodeHash(treeRoot(leaves, lo, lo + k), treeRoot(leaves, lo + k, hi));
}
export const rootHex = (leaves, size = leaves.length) => hex(treeRoot(leaves, 0, size));

/** Inclusion proof (audit path) of leaf m in the tree of the first n leaves: hex hashes, bottom up (RFC 6962 2.1.1). */
export function inclusionProof(leaves, m, n = leaves.length) {
  const path = (lo, hi, m) => {
    const size = hi - lo;
    if (size <= 1) return [];
    const k = split(size);
    return m < k ? [...path(lo, lo + k, m), hex(treeRoot(leaves, lo + k, hi))] : [...path(lo + k, hi, m - k), hex(treeRoot(leaves, lo, lo + k))];
  };
  if (m < 0 || m >= n) throw new Error('leaf index out of range');
  return path(0, n, m);
}

/** Checks an inclusion proof: the leaf at index m of a tree of size n hashes up to root (RFC 9162 2.1.3.2). */
export function verifyInclusion(leafHex, m, n, proof, rootHexWanted) {
  if (!(m >= 0 && m < n)) return false;
  let fn = m, sn = n - 1, r = fromHex(leafHex);
  for (const p of proof) {
    if (sn === 0) return false;
    const ph = fromHex(p);
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(ph, r);
      if (fn % 2 === 0) while (fn % 2 === 0 && fn !== 0) { fn >>= 1; sn >>= 1; }
    } else r = nodeHash(r, ph);
    fn >>= 1; sn >>= 1;
  }
  return sn === 0 && hex(r) === String(rootHexWanted).replace(/^0x/, '').toLowerCase();
}

/** Consistency proof between the tree of the first m leaves and that of the first n (RFC 6962 2.1.2). */
export function consistencyProof(leaves, m, n = leaves.length) {
  if (!(m > 0 && m <= n)) throw new Error('bad sizes');
  const sub = (lo, hi, m, whole) => {
    const size = hi - lo;
    if (m === size) return whole ? [] : [hex(treeRoot(leaves, lo, hi))];
    const k = split(size);
    return m <= k ? [...sub(lo, lo + k, m, whole), hex(treeRoot(leaves, lo + k, hi))] : [...sub(lo + k, hi, m - k, false), hex(treeRoot(leaves, lo, lo + k))];
  };
  return m === n ? [] : sub(0, n, m, true);
}

/** Checks a consistency proof: the tree of size n (root2) contains the tree of size m (root1) unchanged (RFC 9162 2.1.4.2). */
export function verifyConsistency(m, n, root1, root2, proof) {
  const r1 = String(root1).replace(/^0x/, '').toLowerCase(), r2 = String(root2).replace(/^0x/, '').toLowerCase();
  if (m === n) return proof.length === 0 && r1 === r2;
  if (!(m > 0 && m < n) || !proof.length) return false;
  let path = proof.map(fromHex);
  if ((m & (m - 1)) === 0) path = [fromHex(r1), ...path]; // m a power of two: the old root is the first node
  let fn = m - 1, sn = n - 1;
  while (fn % 2 === 1) { fn >>= 1; sn >>= 1; }
  let fr = path[0], sr = path[0];
  for (const c of path.slice(1)) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) {
      fr = nodeHash(c, fr); sr = nodeHash(c, sr);
      if (fn % 2 === 0) while (fn % 2 === 0 && fn !== 0) { fn >>= 1; sn >>= 1; }
    } else sr = nodeHash(sr, c);
    fn >>= 1; sn >>= 1;
  }
  return sn === 0 && hex(fr) === r1 && hex(sr) === r2;
}

// ---- checkpoints ----------------------------------------------------------------------------------------------------
/**
 * A checkpoint: { v: 1, log, seq, size, root, prev, time }, signed. Its hash (anchored on chain) is SHA-256 of the
 * canonical JSON of those fields; prev is the hash of the checkpoint before (or 64 zeros for the first).
 */
export const CHECKPOINT_FIELDS = ['v', 'log', 'seq', 'size', 'root', 'prev', 'time'];
export const checkpointBody = (c) => canonical(Object.fromEntries(CHECKPOINT_FIELDS.map((k) => [k, c[k]])));
export const checkpointHash = (c) => hex(sha256(enc.encode(checkpointBody(c))));

/**
 * Checks a checkpoint's Ed25519 signature with the log's public key (raw 32 bytes, hex). Uses WebCrypto (browsers,
 * Node 20+); resolves true/false.
 */
export async function verifyCheckpointSignature(c, publicKeyHex) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error('WebCrypto is not available here');
  const key = await subtle.importKey('raw', fromHex(publicKeyHex), { name: 'Ed25519' }, false, ['verify']);
  return subtle.verify({ name: 'Ed25519' }, key, fromHex(c.sig), enc.encode(checkpointBody(c)));
}

/** The anchor event's data as the F4IR anchor contract logs it: Anchored(uint64 seq, bytes32 checkpoint, uint64 size). */
export const ANCHOR_EVENT = 'Anchored(uint64,bytes32,uint64)';
/** keccak256 of ANCHOR_EVENT: the event's first log topic (fixed; tests/ledger.test.mjs recomputes it). */
export const ANCHOR_TOPIC = '0x8a625ff6b600489e76c9caf3b3e78a6b1cf48af724479bd7bdca61de573a6412';
const word = (n) => '0x' + BigInt(n).toString(16).padStart(64, '0');

/** Reads one Anchored log (eth_getLogs entry): { seq, checkpoint (hex, no 0x), size, tx, block }. */
export function parseAnchorLog(l) {
  const data = String(l.data || '').replace(/^0x/, '');
  if (!l.topics || String(l.topics[0]).toLowerCase() !== ANCHOR_TOPIC || data.length !== 128) return null;
  return { seq: Number(BigInt(l.topics[1])), checkpoint: data.slice(0, 64).toLowerCase(), size: Number(BigInt('0x' + data.slice(64))), tx: l.transactionHash, block: Number(BigInt(l.blockNumber)) };
}

/**
 * Asks a chain (JSON-RPC over HTTP, e.g. Arbitrum's public endpoint) for the anchor of checkpoint seq, logged by the
 * contract at that address in that block. Resolves the anchor ({ seq, checkpoint, size, tx, block }) or null. The
 * answer comes from the chain, not from the casino: compare its checkpoint with checkpointHash(the signed checkpoint).
 */
export async function fetchAnchor(rpc, contract, seq, block, { fetch: f = globalThis.fetch } = {}) {
  const res = await f(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getLogs', params: [{ address: contract, topics: [ANCHOR_TOPIC, word(seq)], fromBlock: '0x' + Number(block).toString(16), toBlock: '0x' + Number(block).toString(16) }] }) });
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || 'the chain refused the query');
  const logs = (j.result || []).filter((l) => String(l.address).toLowerCase() === String(contract).toLowerCase() && !l.removed).map(parseAnchorLog).filter(Boolean);
  return logs.find((a) => a.seq === Number(seq)) || null;
}
