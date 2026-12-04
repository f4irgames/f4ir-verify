"""The F4IR provably fair recipe, as every F4IR game uses it (the same as verify/js/fair.mjs).

  server seed     a 64-character hex text, secret until revealed; before the round only sha256(server seed) is shown
  random numbers  HMAC-SHA256(key = server seed, message = f"{client_seed}:{nonce}:{cursor}"), cursor 0, 1, 2 ...;
                  each digest gives eight 32-bit numbers (big-endian), used in order
  int(n)          an unbiased whole number 0 .. n-1: numbers at or above floor(2**32 / n) * n are skipped
  shuffle         Fisher-Yates from the last position down, the swap partner of position i is int(i + 1)
  seed chains     L(k) = sha256(L(k-1)); commitment L(N); the round with nonce n uses the key L(N-1-n), and its
                  hash sha256(key) hashed n more times must give the commitment
"""
import hashlib
import hmac
import re


def hash_seed(seed):
    return hashlib.sha256(str(seed).encode("utf-8")).hexdigest()


class HmacRng:
    """The game's random numbers for one round. With trace=[] every HMAC block and every number taken is recorded."""

    def __init__(self, server_seed, client_seed, nonce, trace=None):
        self.key = str(server_seed).encode("utf-8")
        self.client_seed = str(client_seed)
        self.nonce = int(nonce)
        self.cursor = 0
        self.buf = b""
        self.pos = 32
        self.trace = trace

    def next_uint32(self):
        if self.pos >= 32:
            message = f"{self.client_seed}:{self.nonce}:{self.cursor}"
            self.cursor += 1
            self.buf = hmac.new(self.key, message.encode("utf-8"), hashlib.sha256).digest()
            self.pos = 0
            if self.trace is not None:
                self.trace.append({"kind": "block", "cursor": self.cursor - 1, "message": message, "digest": self.buf.hex()})
        v = int.from_bytes(self.buf[self.pos:self.pos + 4], "big")
        self.pos += 4
        return v

    def int(self, n):
        if n <= 1:
            return 0
        limit = (4294967296 // n) * n
        skipped = 0
        while True:
            v = self.next_uint32()
            if v < limit:
                break
            skipped += 1
        r = v % n
        if self.trace is not None:
            self.trace.append({"kind": "int", "n": n, "value": v, "result": r, "skipped": skipped})
        return r


def shuffle(items, rng):
    out = list(items)
    for i in range(len(out) - 1, 0, -1):
        j = rng.int(i + 1)
        out[i], out[j] = out[j], out[i]
    return out


def check_seeds(fair):
    key, h, nonce = fair.get("server_seed"), fair.get("server_seed_hash"), fair.get("nonce")
    chain, length = fair.get("chain"), fair.get("chain_length")
    key_ok = isinstance(key, str) and re.fullmatch(r"[0-9a-f]{64}", key) is not None and hash_seed(key) == h
    if not chain:
        return {"key_matches_hash": key_ok, "links_to_commitment": None, "ok": key_ok}
    link_ok = False
    if key_ok and isinstance(nonce, int) and nonce >= 0 and (not length or nonce < length):
        x = h
        for _ in range(nonce):
            x = hash_seed(x)
        link_ok = x == chain
    return {"key_matches_hash": key_ok, "links_to_commitment": link_ok, "ok": key_ok and link_ok}


def js_round(v):
    """JavaScript's Math.round: halves go up (towards +infinity)."""
    import math
    r = math.floor(v)
    return r + 1 if v - r >= 0.5 else r
