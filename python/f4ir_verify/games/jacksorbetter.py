"""Jacks or Better, hands and High Card Gamble steps (see verify/js/games/jacksorbetter.mjs)."""
from ..fair import HmacRng, shuffle

ID, NAME = "jacksorbetter", "Jacks or Better"
SUITS, RANKS = ["c", "h", "s", "d"], ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"]
PAY_PER_COIN = {"ROYAL_FLUSH": 250, "STRAIGHT_FLUSH": 50, "FOUR_OF_A_KIND": 25, "FULL_HOUSE": 8, "FLUSH": 5, "STRAIGHT": 4,
                "THREE_OF_A_KIND": 3, "TWO_PAIR": 2, "JACKS_OR_BETTER": 1, "NOTHING": 0}


def card_name(c): return RANKS[c % 13] + SUITS[c // 13]


def evaluate(cards):
    counts = [0] * 13
    flush = True
    s0 = cards[0] // 13
    for c in cards:
        counts[c % 13] += 1
        if c // 13 != s0:
            flush = False
    groups = sorted((n for n in counts if n > 0), reverse=True)
    straight, high = False, -1
    if len(groups) == 5:
        ranks = [r for r in range(13) if counts[r]]
        if ranks[4] - ranks[0] == 4:
            straight, high = True, ranks[4]
        elif ranks[4] == 12 and ranks[3] == 3:
            straight, high = True, 3
    if straight and flush:
        return "ROYAL_FLUSH" if high == 12 else "STRAIGHT_FLUSH"
    if groups[0] == 4: return "FOUR_OF_A_KIND"
    if groups[0] == 3 and groups[1] == 2: return "FULL_HOUSE"
    if flush: return "FLUSH"
    if straight: return "STRAIGHT"
    if groups[0] == 3: return "THREE_OF_A_KIND"
    if groups[0] == 2 and groups[1] == 2: return "TWO_PAIR"
    if groups[0] == 2:
        for r in range(9, 13):
            if counts[r] == 2:
                return "JACKS_OR_BETTER"
    return "NOTHING"


def pay_coins(hand, coins): return 4000 if hand == "ROYAL_FLUSH" and coins == 5 else PAY_PER_COIN[hand] * coins


def _hand(proof, trace):
    f, inp = proof["fair"], proof["input"]
    hands, coin, coins, holds = inp["hands"], inp["coin"], inp["coins"], inp["holds"]
    rng = HmacRng(f["server_seed"], f["client_seed"], f["nonce"], trace)
    d = shuffle(list(range(52)), rng)
    dealt = d[:5]
    rest = [c for c in range(52) if c not in dealt]
    draws = [d[5:10]]
    for _ in range(1, hands):
        draws.append(shuffle(rest, rng)[:5])
    finals = []
    for dk in draws:
        n, hand = 0, []
        for i, c in enumerate(dealt):
            if holds[i]:
                hand.append(c)
            else:
                hand.append(dk[n]); n += 1
        finals.append(hand)
    ranks = [evaluate(h) for h in finals]
    wins = [pay_coins(r, coins) * coin for r in ranks]
    return {"kind": "hand", "dealt": [card_name(c) for c in dealt], "finals": [[card_name(c) for c in h] for h in finals], "ranks": ranks, "wins": wins,
            "draws": [[card_name(c) for c in dk] for dk in draws], "stake": coin * coins * hands, "win": sum(wins),
            "events": [{"kind": "card", "card": card_name(c), "index": i, "to": "deal"} for i, c in enumerate(dealt)] + [{"kind": "hold", "holds": holds}, {"kind": "draw"}, {"kind": "settle"}]}


def _gamble(proof, trace):
    f, inp = proof["fair"], proof["input"]
    d = shuffle(list(range(52)), HmacRng(f["server_seed"], f["client_seed"], f["nonce"], trace))
    dealer, hidden = d[0], d[1:5]
    slot, bank = inp["slot"], inp["bank_before"]
    card = hidden[slot - 2] if 2 <= slot <= 5 else None
    stake = bank // 2 if inp.get("half") else bank
    p, q = (card % 13 if card is not None else -1), dealer % 13
    result = "win" if p > q else "lose" if p < q else "tie"
    win = stake * 2 if result == "win" else stake if result == "tie" else 0
    out = {"kind": "gamble", "dealer": card_name(dealer), "hidden": [card_name(c) for c in hidden], "card": card_name(card) if card is not None else None,
           "result": result, "stake": stake, "win": win, "events": [{"kind": "card", "card": card_name(dealer), "index": 0, "to": "dealer"}, {"kind": "pick", "slot": slot}, {"kind": "settle"}]}
    if card is None:
        out["error"] = "slot must be 2 to 5"
    return out


def recompute(proof, trace=None):
    return _gamble(proof, trace) if proof.get("kind") == "gamble" else _hand(proof, trace)


def compare(recorded, c):
    diffs = []
    if c["kind"] == "gamble":
        items = (("dealer's card", recorded.get("dealer"), c["dealer"]), ("face-down cards", recorded.get("hidden"), c["hidden"]),
                 ("card turned", recorded.get("card"), c["card"]), ("result", recorded.get("result"), c["result"]))
    else:
        items = (("deal", recorded.get("dealt"), c["dealt"]), ("final hands", recorded.get("finals"), c["finals"]), ("hands made", recorded.get("ranks"), c["ranks"]))
    for what, a, b in items + (("stake", recorded.get("stake"), c["stake"]), ("win", recorded.get("win"), c["win"])):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})
    return diffs
