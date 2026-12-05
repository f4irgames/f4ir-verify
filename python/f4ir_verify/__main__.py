"""python -m f4ir_verify [--ledger] <proof.json | proof id | url> ... : checks proofs and prints the result.

A proof id is fetched from https://verify.f4ir.games (another verifier: set F4IR_VERIFY_URL).
--ledger also checks each round's place in the casino's sealed ledger: the inclusion proof, the checkpoint's
signature (needs `pip install cryptography`) and its anchor, read from the chain itself (another endpoint: set
F4IR_ANCHOR_RPC).
Exit code 0: every proof checked out; 1: at least one did not; 3: a round's seed is still in use."""
import json
import os
import sys
import urllib.error
import urllib.request

from . import verify_proof
from . import ledger as L

BASE = os.environ.get("F4IR_VERIFY_URL", "https://verify.f4ir.games").rstrip("/")


def load(arg):
    if arg.startswith("http://") or arg.startswith("https://"):
        url = arg if "/proof/" in arg else arg.replace("/replay/", "/proof/")
    elif arg.endswith(".json"):
        with open(arg, encoding="utf-8") as f:
            return json.load(f)
    else:
        url = f"{BASE}/proof/{arg}"
    with urllib.request.urlopen(url, timeout=20) as r:  # noqa: S310 - the user's own choice of proof address
        return json.loads(r.read().decode("utf-8"))


def get_json(url):
    try:
        with urllib.request.urlopen(url, timeout=20) as r:  # noqa: S310 - the verifier the user chose
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, {}


def check_ledger(p):
    """Prints the round's ledger checks; returns False when one fails."""
    status, inc = get_json(f"{BASE}/ledger/inclusion/{p['proof']}")
    if status == 404:
        print("    ledger: not in the ledger yet (rounds are added as they are published)")
        return True
    if status != 200:
        print(f"    ledger: the verifier did not answer ({status})")
        return False
    _, summary = get_json(f"{BASE}/ledger")
    mine = L.leaf_hash(p)
    leaf_ok = mine == inc["leaf_hash"]
    print(f"    ledger: leaf {inc['leaf_index']}  {'OK' if leaf_ok else 'FAILED (the proof does not hash to the leaf)'}")
    cp = inc.get("checkpoint")
    if not cp:
        print("    ledger: in the next hourly checkpoint")
        return leaf_ok
    inc_ok = leaf_ok and L.verify_inclusion(mine, inc["leaf_index"], cp["size"], inc["path"], cp["root"])
    sig = L.verify_checkpoint_signature(cp, (summary.get("key") or {}).get("public", ""))
    print(f"    ledger: in checkpoint {cp['seq']} ({cp['size']} rounds)  {'OK' if inc_ok else 'FAILED'};"
          f" signature {'OK' if sig else 'not checked (pip install cryptography)' if sig is None else 'FAILED'}")
    ok = inc_ok and sig is not False
    a = inc.get("anchor")
    cfg = summary.get("anchoring") or {}
    if not a:
        print("    ledger: checkpoint not anchored on chain yet")
        return ok
    try:
        chain = L.fetch_anchor(os.environ.get("F4IR_ANCHOR_RPC") or cfg["rpc"], cfg["contract"], a["seq"], a["block"])
    except Exception as e:  # noqa: BLE001 - any network trouble is reported, not fatal
        print(f"    ledger: the chain did not answer ({e})")
        return ok
    anchored = bool(chain) and chain["checkpoint"] == L.checkpoint_hash(cp)
    where = f"{cfg.get('network')} contract {cfg.get('contract')} block {a['block']}"
    print(f"    ledger: anchored on {where}  {'OK' if anchored else 'FAILED (the chain has another hash)' if chain else 'FAILED (no such anchor on chain)'}")
    return ok and anchored


def main(argv):
    ledger = "--ledger" in argv
    argv = [a for a in argv if a != "--ledger"]
    if not argv:
        print(__doc__.strip())
        return 2
    bad = waiting = 0
    for arg in argv:
        proof = load(arg)
        for p in proof if isinstance(proof, list) else [proof]:
            if p.get("status") == "seed_in_use":
                print(f"{p.get('proof', '?')}  {p.get('game')}  WAITING  the server seed is still in use; check again once the player changes the seed")
                waiting += 1
                continue
            r = verify_proof(p)
            c = r["checks"]
            line = f"{p.get('proof', '?')}  {p.get('game')}  {'OK' if r['ok'] else 'FAILED'}"
            if c:
                line += "  key=%s chain=%s outcome=%s rules=%s" % (c.get("key_matches_hash"), c.get("links_to_commitment"), c.get("outcome_matches"), c.get("rules_followed"))
            print(line)
            for d in r["differences"]:
                print(f"    {d['what']}: recorded {json.dumps(d['recorded'])}, the seeds give {json.dumps(d['computed'])}")
            if r["error"]:
                print(f"    {r['error']}")
            bad += 0 if r["ok"] else 1
            if ledger and p.get("proof") and not check_ledger(p):
                bad += 1
    return 1 if bad else 3 if waiting else 0


def cli():
    sys.exit(main(sys.argv[1:]))


if __name__ == "__main__":
    cli()
