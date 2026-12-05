"""f4ir-verify: the round ledger (the same functions as verify/js/ledger.mjs, tested against the same vectors).

Every published round proof is a leaf of an append-only Merkle tree built as Certificate Transparency builds its logs
(RFC 6962 / RFC 9162 section 2.1):

    leaf data = the proof as canonical JSON (keys sorted, no spaces)     leaf hash = SHA-256(0x00 || leaf data)
    node      = SHA-256(0x01 || left || right)

The casino signs a checkpoint of the tree every hour (Ed25519) and writes the newest checkpoint's hash on Arbitrum
every six hours. Signature checks need the `cryptography` package (pip install cryptography); everything else needs
nothing beyond the standard library.
"""
import hashlib
import json
from decimal import Decimal

ZERO_HASH = "0" * 64
CHECKPOINT_FIELDS = ["v", "log", "seq", "size", "root", "prev", "time"]
ANCHOR_EVENT = "Anchored(uint64,bytes32,uint64)"
ANCHOR_TOPIC = "0x8a625ff6b600489e76c9caf3b3e78a6b1cf48af724479bd7bdca61de573a6412"


def _sha(b):
    return hashlib.sha256(b).digest()


def _js_number(x):
    """A number exactly as JavaScript's JSON.stringify writes it."""
    if isinstance(x, int):
        return str(x)
    if x != x or x in (float("inf"), float("-inf")):
        return "null"
    if x.is_integer() and abs(x) < 1e21:
        return str(int(x))
    r = repr(x)
    if "e" not in r:
        return r
    if 1e-6 <= abs(x) < 1e21:
        s = format(Decimal(r), "f")
        return s.rstrip("0").rstrip(".") if "." in s else s
    m, e = r.split("e")
    e = int(e)
    return f"{m}e{'+' if e > 0 else '-'}{abs(e)}"


def canonical(v):
    """Canonical JSON: object keys sorted at every level, no whitespace (what a leaf hashes)."""
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, (int, float)):
        return _js_number(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, (list, tuple)):
        return "[" + ",".join(canonical(x) for x in v) + "]"
    if isinstance(v, dict):
        # keys in UTF-16 code unit order, as JavaScript sorts them
        keys = sorted(v.keys(), key=lambda k: k.encode("utf-16-be"))
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + canonical(v[k]) for k in keys) + "}"
    raise TypeError(f"cannot canonicalise {type(v).__name__}")


def leaf_hash(proof):
    """The leaf hash (hex) of a public round proof."""
    return _sha(b"\x00" + canonical(proof).encode("utf-8")).hex()


def _node(l, r):
    return _sha(b"\x01" + l + r)


def _split(n):
    k = 1
    while k * 2 < n:
        k *= 2
    return k


def tree_root(leaves, lo=0, hi=None):
    """Merkle tree hash (bytes) of leaf hashes (hex) [lo, hi)."""
    hi = len(leaves) if hi is None else hi
    n = hi - lo
    if n == 0:
        return _sha(b"")
    if n == 1:
        return bytes.fromhex(leaves[lo])
    k = _split(n)
    return _node(tree_root(leaves, lo, lo + k), tree_root(leaves, lo + k, hi))


def root_hex(leaves, size=None):
    return tree_root(leaves, 0, len(leaves) if size is None else size).hex()


def inclusion_proof(leaves, m, n=None):
    n = len(leaves) if n is None else n
    if not 0 <= m < n:
        raise ValueError("leaf index out of range")

    def path(lo, hi, m):
        size = hi - lo
        if size <= 1:
            return []
        k = _split(size)
        if m < k:
            return path(lo, lo + k, m) + [tree_root(leaves, lo + k, hi).hex()]
        return path(lo + k, hi, m - k) + [tree_root(leaves, lo, lo + k).hex()]
    return path(0, n, m)


def verify_inclusion(leaf, m, n, proof, root):
    """The leaf at index m of a tree of size n hashes up to root with this audit path (RFC 9162 2.1.3.2)."""
    if not 0 <= m < n:
        return False
    fn, sn, r = m, n - 1, bytes.fromhex(leaf)
    for p in proof:
        if sn == 0:
            return False
        ph = bytes.fromhex(p)
        if fn % 2 == 1 or fn == sn:
            r = _node(ph, r)
            if fn % 2 == 0:
                while fn % 2 == 0 and fn != 0:
                    fn >>= 1
                    sn >>= 1
        else:
            r = _node(r, ph)
        fn >>= 1
        sn >>= 1
    return sn == 0 and r.hex() == str(root).lower().removeprefix("0x")


def consistency_proof(leaves, m, n=None):
    n = len(leaves) if n is None else n
    if not 0 < m <= n:
        raise ValueError("bad sizes")
    if m == n:
        return []

    def sub(lo, hi, m, whole):
        size = hi - lo
        if m == size:
            return [] if whole else [tree_root(leaves, lo, hi).hex()]
        k = _split(size)
        if m <= k:
            return sub(lo, lo + k, m, whole) + [tree_root(leaves, lo + k, hi).hex()]
        return sub(lo + k, hi, m - k, False) + [tree_root(leaves, lo, lo + k).hex()]
    return sub(0, n, m, True)


def verify_consistency(m, n, root1, root2, proof):
    """The tree of size n (root2) holds the tree of size m (root1) unchanged (RFC 9162 2.1.4.2)."""
    r1, r2 = str(root1).lower().removeprefix("0x"), str(root2).lower().removeprefix("0x")
    if m == n:
        return len(proof) == 0 and r1 == r2
    if not (0 < m < n) or not proof:
        return False
    path = [bytes.fromhex(p) for p in proof]
    if m & (m - 1) == 0:
        path = [bytes.fromhex(r1)] + path
    fn, sn = m - 1, n - 1
    while fn % 2 == 1:
        fn >>= 1
        sn >>= 1
    fr = sr = path[0]
    for c in path[1:]:
        if sn == 0:
            return False
        if fn % 2 == 1 or fn == sn:
            fr, sr = _node(c, fr), _node(c, sr)
            if fn % 2 == 0:
                while fn % 2 == 0 and fn != 0:
                    fn >>= 1
                    sn >>= 1
        else:
            sr = _node(sr, c)
        fn >>= 1
        sn >>= 1
    return sn == 0 and fr.hex() == r1 and sr.hex() == r2


def checkpoint_body(c):
    return canonical({k: c.get(k) for k in CHECKPOINT_FIELDS})


def checkpoint_hash(c):
    """The checkpoint's hash: what is anchored on chain."""
    return _sha(checkpoint_body(c).encode("utf-8")).hex()


def verify_checkpoint_signature(c, public_key_hex):
    """True/False; None when the `cryptography` package is not installed."""
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        from cryptography.exceptions import InvalidSignature
    except ImportError:
        return None
    try:
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(public_key_hex)).verify(bytes.fromhex(c["sig"]), checkpoint_body(c).encode("utf-8"))
        return True
    except (InvalidSignature, ValueError, KeyError):
        return False


def parse_anchor_log(log):
    data = str(log.get("data", "")).removeprefix("0x")
    topics = log.get("topics") or []
    if not topics or str(topics[0]).lower() != ANCHOR_TOPIC or len(data) != 128:
        return None
    return {"seq": int(topics[1], 16), "checkpoint": data[:64].lower(), "size": int(data[64:], 16),
            "tx": log.get("transactionHash"), "block": int(log.get("blockNumber"), 16)}


def fetch_anchor(rpc, contract, seq, block, timeout=20):
    """Asks the chain (JSON-RPC over HTTP) for the anchor of checkpoint seq logged by that contract in that block."""
    import urllib.request
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "eth_getLogs", "params": [{
        "address": contract, "topics": [ANCHOR_TOPIC, "0x" + format(int(seq), "064x")],
        "fromBlock": hex(int(block)), "toBlock": hex(int(block))}]}).encode()
    req = urllib.request.Request(rpc, data=body, headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 - the chain's public endpoint
        j = json.loads(r.read().decode("utf-8"))
    if j.get("error"):
        raise RuntimeError(j["error"].get("message", "the chain refused the query"))
    for log in j.get("result") or []:
        if str(log.get("address", "")).lower() != str(contract).lower() or log.get("removed"):
            continue
        a = parse_anchor_log(log)
        if a and a["seq"] == int(seq):
            return a
    return None
