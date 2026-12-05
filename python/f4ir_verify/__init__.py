"""f4ir-verify: check any round of an F4IR table game yourself, from its public proof alone.

    from f4ir_verify import verify_proof
    r = verify_proof(proof)          # proof: the JSON from verify.f4ir.games/proof/<id>
    r["ok"], r["checks"], r["differences"], r["computed"]

The same rules and results as the JavaScript library (verify/js); both are tested against the same vectors, made
with the games' own code. Money is in cents. Python 3.10 or newer, nothing to install (the ledger's signature check uses `cryptography` when installed).
"""
from .fair import HmacRng, shuffle, check_seeds, hash_seed
from .games import GAMES

VERSION = "1.1.0"
__all__ = ["verify_proof", "check_seeds", "hash_seed", "HmacRng", "shuffle", "GAMES", "VERSION"]


def verify_proof(proof, trace=None):
    game = GAMES.get(proof.get("game") if isinstance(proof, dict) else None)
    if not game:
        return {"ok": False, "game": proof.get("game") if isinstance(proof, dict) else None, "checks": {}, "computed": None, "differences": [],
                "error": f"no rules for game {proof.get('game') if isinstance(proof, dict) else None}"}
    fair = proof.get("fair") or {}
    if not fair.get("server_seed"):
        return {"ok": False, "game": proof["game"], "checks": {"seed_revealed": False}, "computed": None, "differences": [],
                "error": "seed in use: this round can be checked once its key is revealed"}
    seeds = check_seeds(fair)
    computed, differences, error = None, [], None
    try:
        computed = game.recompute(proof, trace=trace)
        differences = game.compare(proof.get("recorded") or {}, computed)
        error = computed.get("error")
    except Exception as e:  # noqa: BLE001 - a malformed proof is reported, not raised
        error = f"the round could not be played again: {e}"
    checks = {
        "key_matches_hash": seeds["key_matches_hash"],
        "links_to_commitment": seeds["links_to_commitment"],
        "outcome_matches": computed is not None and not differences,
        "rules_followed": computed is not None and not error,
    }
    ok = checks["key_matches_hash"] and checks["links_to_commitment"] is not False and checks["outcome_matches"] and checks["rules_followed"]
    return {"ok": ok, "game": proof["game"], "checks": checks, "computed": computed, "differences": differences, "error": error}
