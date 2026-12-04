"""python -m f4ir_verify <proof.json | proof id | url> ... : checks proofs and prints the result.

A proof id is fetched from https://verify.f4ir.games (another verifier: set F4IR_VERIFY_URL).
Exit code 0: every proof checked out; 1: at least one did not; 3: a round's seed is still in use."""
import json
import os
import sys
import urllib.request

from . import verify_proof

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


def main(argv):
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
    return 1 if bad else 3 if waiting else 0


def cli():
    sys.exit(main(sys.argv[1:]))


if __name__ == "__main__":
    cli()
