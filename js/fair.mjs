// The F4IR provably fair recipe, as every F4IR game uses it.
//
//   server seed    a 64-character hex text, secret until revealed; before the round only sha256(server seed) is shown
//   random numbers HMAC-SHA256(key = server seed, message = `${clientSeed}:${nonce}:${cursor}`), cursor 0, 1, 2 ...;
//                  each digest gives eight 32-bit numbers (big-endian), used in order
//   int(n)         an unbiased whole number 0 .. n-1: numbers at or above floor(2^32 / n) * n are skipped
//   shuffle        Fisher-Yates from the last position down, the swap partner of position i is int(i + 1)
//   seed chains    L(k) = sha256(L(k-1)); commitment L(N); the round with nonce n uses the key L(N-1-n), and its
//                  hash sha256(key) hashed n more times must give the commitment
//
// Hashes are of the seed as text (UTF-8), in lowercase hex, exactly as the games compute them.
import { sha256Hex, hmacSha256, hex } from './sha256.mjs';

export const hashSeed = (seed) => sha256Hex(String(seed));

/**
 * The game's random numbers for one round. With trace = [] every HMAC block and every number taken is recorded,
 * for the replay's "show the maths".
 */
export class HmacRng {
  constructor(serverSeed, clientSeed, nonce, trace = null) {
    this.serverSeed = String(serverSeed);
    this.clientSeed = String(clientSeed);
    this.nonce = Number(nonce);
    this.cursor = 0;
    this.buf = null;
    this.pos = 32;
    this.trace = trace;
  }

  nextUint32() {
    if (this.pos >= 32) {
      const message = `${this.clientSeed}:${this.nonce}:${this.cursor++}`;
      this.buf = hmacSha256(this.serverSeed, message);
      this.pos = 0;
      if (this.trace) this.trace.push({ kind: 'block', cursor: this.cursor - 1, message, digest: hex(this.buf) });
    }
    const b = this.buf;
    const v = ((b[this.pos] << 24) | (b[this.pos + 1] << 16) | (b[this.pos + 2] << 8) | b[this.pos + 3]) >>> 0;
    this.pos += 4;
    return v;
  }

  next() {
    return this.nextUint32() / 4294967296;
  }

  int(n) {
    if (n <= 1) return 0;
    const limit = Math.floor(4294967296 / n) * n;
    let v;
    let skipped = 0;
    do { v = this.nextUint32(); if (v >= limit) skipped++; } while (v >= limit);
    const r = v % n;
    if (this.trace) this.trace.push({ kind: 'int', n, value: v, result: r, skipped, block: this.cursor - 1, word: this.pos / 4 - 1 });
    return r;
  }
}

/** Fisher-Yates from the last position down (the order the games use). */
export function shuffle(items, rng) {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const t = out[i];
    out[i] = out[j];
    out[j] = t;
  }
  return out;
}

/**
 * Checks a round's revealed key: sha256(key) is the hash shown before the round, and for a seed chain that hash,
 * hashed `nonce` more times, is the chain's commitment.
 * @returns {{ key_matches_hash: boolean, links_to_commitment: boolean | null, ok: boolean }}
 */
export function checkSeeds({ server_seed: key, server_seed_hash: hash, nonce, chain = null, chain_length: length = null }) {
  const keyOk = typeof key === 'string' && /^[0-9a-f]{64}$/.test(key) && hashSeed(key) === hash;
  if (!chain) return { key_matches_hash: keyOk, links_to_commitment: null, ok: keyOk };
  let linkOk = false;
  if (keyOk && Number.isInteger(nonce) && nonce >= 0 && (!length || nonce < length)) {
    let h = hash;
    for (let i = 0; i < nonce; i++) h = hashSeed(h);
    linkOk = h === chain;
  }
  return { key_matches_hash: keyOk, links_to_commitment: linkOk, ok: keyOk && linkOk };
}
