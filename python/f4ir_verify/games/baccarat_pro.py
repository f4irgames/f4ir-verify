"""F4IR Baccarat Pro (see verify/js/games/baccarat-pro.mjs)."""
import math
from ..fair import HmacRng, shuffle

ID, NAME = "baccarat-pro", "F4IR Baccarat Pro"
SUITS = ["s", "h", "c", "d"]
RANKS = ["a", "2", "3", "4", "5", "6", "7", "8", "9", "10", "j", "q", "k"]
VALUE = {"a": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9, "10": 0, "j": 0, "q": 0, "k": 0}
AREAS = ["bPlayer", "bBanker", "bTie", "bPlayerPair", "bBankerPair", "bEitherPair", "bPerfectPair", "bBig", "bSmall"]
PAYOUT = {"bPlayer": 2, "bBanker": 1.95, "bTie": 9, "bPlayerPair": 12, "bBankerPair": 12, "bEitherPair": 6, "bPerfectPair": 26, "bBig": 1.54, "bSmall": 2.5}


def value(c): return VALUE[c[2:]]
def rank(c): return c[2:]
def make_shoe(): return [s + ":" + r for _ in range(8) for s in SUITS for r in RANKS]
def points(cards): return sum(value(c) for c in cards) % 10


def banker_draws(b, p3):
    if p3 is None:
        return b <= 5
    if b <= 2:
        return True
    return {3: p3 != 8, 4: 2 <= p3 <= 7, 5: 4 <= p3 <= 7, 6: p3 in (6, 7)}.get(b, False)


def recompute(proof, trace=None):
    f = proof["fair"]
    shoe = shuffle(make_shoe(), HmacRng(f["server_seed"], f["client_seed"], f["nonce"], trace))
    i = 0
    events = []

    def nxt(to):
        nonlocal i
        card = shoe[i]
        events.append({"kind": "card", "card": card, "index": i, "to": to})
        i += 1
        return card

    player, banker = [nxt("player")], [nxt("banker")]
    player.append(nxt("player")); banker.append(nxt("banker"))
    p, b = points(player), points(banker)
    if p < 8 and b < 8:
        p3 = None
        if p <= 5:
            c = nxt("player"); player.append(c); p3 = value(c); p = points(player)
        if banker_draws(b, p3):
            banker.append(nxt("banker")); b = points(banker)
    tie, pp, bp = p == b, rank(player[0]) == rank(player[1]), rank(banker[0]) == rank(banker[1])
    won = {"bPlayer": p > b, "bBanker": b > p, "bTie": tie, "bPlayerPair": pp, "bBankerPair": bp, "bEitherPair": pp or bp,
           "bPerfectPair": player[0] == player[1] or banker[0] == banker[1], "bBig": len(player) + len(banker) > 4, "bSmall": len(player) + len(banker) == 4}
    bets = proof["input"].get("bets") or {}
    wins, back, win, stake, error = {}, 0, 0, 0, None
    for k in bets:
        if k not in AREAS:
            error = f"unknown bet {k}"
    for a in AREAS:
        s = bets.get(a) or 0
        w = 0
        if won[a]:
            w = math.floor(s * PAYOUT[a] + 1e-9)
        elif tie and a in ("bPlayer", "bBanker"):
            w = s
            back += s
        wins[a] = w
        win += w
        stake += s
    events.append({"kind": "settle"})
    out = {"cards": shoe[:i], "shoe": shoe, "used": i, "player": player, "banker": banker, "playerPoints": p, "bankerPoints": b, "wins": wins,
           "back": back, "stake": stake, "win": win, "events": events}
    if error:
        out["error"] = error
    return out


def compare(recorded, c):
    diffs = []
    for what, a, b in (("cards dealt, in order", recorded.get("cards"), c["cards"]), ("player points", recorded.get("playerPoints"), c["playerPoints"]),
                       ("banker points", recorded.get("bankerPoints"), c["bankerPoints"]), ("returns per bet", recorded.get("wins"), c["wins"]),
                       ("stake", recorded.get("stake"), c["stake"]), ("win", recorded.get("win"), c["win"])):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})
    return diffs
