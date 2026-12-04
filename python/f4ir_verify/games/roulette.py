"""Prime European Roulette (see verify/js/games/roulette.mjs)."""
from ..fair import HmacRng
from .roulette_bets import SPOTS

ID, NAME, POCKETS = "roulette", "Prime European Roulette", 37
RED = {1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36}


def recompute(proof, trace=None):
    f = proof["fair"]
    number = HmacRng(f["server_seed"], f["client_seed"], f["nonce"], trace).int(POCKETS)
    stake = win = 0
    error = None
    bets = []
    for sid, amount in (proof["input"].get("bets") or {}).items():
        s = SPOTS.get(str(sid))
        if not s:
            error = f"unknown bet spot {sid}"
            continue
        won = number in s[1]
        ret = amount * (s[2] + 1) if won else 0
        stake += amount
        win += ret
        bets.append({"id": str(sid), "type": s[0], "numbers": s[1], "pays": s[2], "label": s[3], "amount": amount, "won": won, "ret": ret})
    out = {"number": number, "colour": "green" if number == 0 else "red" if number in RED else "black", "stake": stake, "win": win,
           "bets": bets, "events": [{"kind": "spin", "number": number}]}
    if error:
        out["error"] = error
    return out


def compare(recorded, c):
    diffs = []
    for what, a, b in (("number", recorded.get("number"), c["number"]), ("stake", recorded.get("stake"), c["stake"]), ("win", recorded.get("win"), c["win"])):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})
    return diffs
