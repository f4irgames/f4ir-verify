"""Premium Blackjack (see verify/js/games/blackjack.mjs for the rules and the proof format)."""
import json
from ..fair import HmacRng, shuffle

ID, NAME, DECKS = "blackjack", "Premium Blackjack", 6
SUITS = ["C", "H", "S", "D"]
RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]
PAYS = {
    "playerPair": {"perfect": 25, "colored": 12, "mixed": 6},
    "dealerPair": {"perfect": 25, "colored": 12, "mixed": 6},
    "twentyOnePlusThree": {"suited-trips": 100, "straight-flush": 40, "trips": 30, "straight": 10, "flush": 5},
}


def make_shoe(decks=DECKS):
    return [r + s for _ in range(decks) for s in SUITS for r in RANKS]


def shoe_from_seeds(server_seed, client_seed, nonce, trace=None):
    return shuffle(make_shoe(), HmacRng(server_seed, client_seed, nonce, trace))


def rank_of(c): return c[:-1]
def suit_of(c): return c[-1]
def red(c): return suit_of(c) in ("H", "D")


def value_of(c):
    r = rank_of(c)
    return 11 if r == "A" else 10 if r in ("J", "Q", "K") else int(r)


def hand_value(cards):
    total, aces = 0, 0
    for c in cards:
        v = value_of(c)
        total += v
        if v == 11:
            aces += 1
    while total > 21 and aces > 0:
        total -= 10
        aces -= 1
    return total, aces > 0


def is_blackjack(cards): return len(cards) == 2 and hand_value(cards)[0] == 21


def pair_type(cards):
    if len(cards) < 2 or rank_of(cards[0]) != rank_of(cards[1]):
        return "none"
    if suit_of(cards[0]) == suit_of(cards[1]):
        return "perfect"
    return "colored" if red(cards[0]) == red(cards[1]) else "mixed"


def straight_value(r): return 1 if r == "A" else RANKS.index(r) + 2


def three_straight(ranks):
    v = sorted(straight_value(r) for r in ranks)
    if v[1] == v[0] + 1 and v[2] == v[1] + 1:
        return True
    return v[0] == 1 and v[1] == 12 and v[2] == 13


def plus3_type(cards, up):
    three = [cards[0], cards[1], up]
    same_rank = all(rank_of(c) == rank_of(three[0]) for c in three)
    same_suit = all(suit_of(c) == suit_of(three[0]) for c in three)
    if same_rank and same_suit:
        return "suited-trips"
    straight = three_straight([rank_of(c) for c in three])
    if same_suit and straight:
        return "straight-flush"
    if same_rank:
        return "trips"
    if straight:
        return "straight"
    if same_suit:
        return "flush"
    return "none"


def side(bet, kind_type, kind):
    if not bet:
        return None
    return {"bet": bet, "type": kind_type, "payout": 0 if kind_type == "none" else bet * (PAYS[kind][kind_type] + 1)}


def recompute(proof, trace=None, shoe=None):
    f = proof.get("fair") or {}
    bets = proof["input"]["bets"]
    actions = proof["input"].get("actions") or []
    shoe = shoe or shoe_from_seeds(f["server_seed"], f["client_seed"], f["nonce"], trace)
    at = 0
    events = []

    def draw(**to):
        nonlocal at
        card = shoe[at]
        events.append({"kind": "card", "card": card, "index": at, **to})
        at += 1
        return card

    defs = sorted(bets["seats"], key=lambda d: d["seatIndex"])

    def hand(seat, idx, bet):
        return {"seatIndex": seat, "handIndex": idx, "cards": [], "bet": bet, "wager": bet, "doubled": False, "fromSplit": False,
                "splitAces": False, "done": False, "busted": False, "blackjack": False, "charlie": False}

    seats = [{"seatIndex": d["seatIndex"], "mainBet": d["mainBet"], "playerPair": d.get("playerPair") or 0,
              "plus3": d.get("twentyOnePlusThree") or 0, "hands": [hand(d["seatIndex"], 0, d["mainBet"])], "initial": []} for d in defs]
    by_seat = {s["seatIndex"]: s for s in seats}
    order = sorted(by_seat, reverse=True)
    dealer = []
    for p in range(2):
        for si in order:
            by_seat[si]["hands"][0]["cards"].append(draw(to="hand", seat=si, hand=0))
        dealer.append(draw(to="dealer", hole=p == 1))
    for s in seats:
        s["initial"] = list(s["hands"][0]["cards"])
        if is_blackjack(s["hands"][0]["cards"]):
            s["hands"][0]["blackjack"] = True
            s["hands"][0]["done"] = True

    def nxt():
        for si in order:
            for h in by_seat[si]["hands"]:
                if not h["done"]:
                    return (si, h["handIndex"])
        return None

    active = nxt()

    def settle_draw(h):
        v = hand_value(h["cards"])[0]
        if v > 21:
            h["busted"] = h["done"] = True
        elif len(h["cards"]) >= 10:
            h["charlie"] = h["done"] = True
        elif v == 21:
            h["done"] = True

    stake = sum(d["mainBet"] + (d.get("playerPair") or 0) + (d.get("twentyOnePlusThree") or 0) for d in defs) + (bets.get("dealerPair") or 0)
    insurance = []
    error = None
    for a in actions:
        t = a["type"]
        if not active:
            error = f"a decision ({t}) after the last hand was done"
            break
        s = by_seat[active[0]]
        h = next(x for x in s["hands"] if x["handIndex"] == active[1])
        events.append({"kind": "action", "action": t, "seat": s["seatIndex"], "hand": h["handIndex"]})
        if t == "insurance":
            amount = s["mainBet"] // 2
            insurance.append({"seat": s["seatIndex"], "amount": amount})
            stake += amount
            continue
        can_double = not h["done"] and len(h["cards"]) == 2 and not h["doubled"]
        can_split = (not h["done"] and not h["fromSplit"] and len(s["hands"]) < 2 and len(h["cards"]) == 2
                     and value_of(h["cards"][0]) == value_of(h["cards"][1]))
        if t == "hit":
            h["cards"].append(draw(to="hand", seat=s["seatIndex"], hand=h["handIndex"]))
            settle_draw(h)
        elif t == "stand":
            h["done"] = True
        elif t == "double":
            if not can_double:
                error = "double was not possible there"
                break
            stake += h["bet"]
            h["wager"] += h["bet"]
            h["doubled"] = True
            h["cards"].append(draw(to="hand", seat=s["seatIndex"], hand=h["handIndex"]))
            settle_draw(h)
            h["done"] = True
        elif t == "split":
            if not can_split:
                error = "split was not possible there"
                break
            stake += h["bet"]
            c1, c2 = h["cards"]
            h2 = hand(s["seatIndex"], len(s["hands"]), h["bet"])
            h2["cards"] = [c2]
            h2["fromSplit"] = True
            h["cards"] = [c1]
            h["fromSplit"] = True
            s["hands"].append(h2)
            aces = value_of(c1) == 11
            if aces:
                h["splitAces"] = h2["splitAces"] = True
                h["done"] = h2["done"] = True
            h["cards"].append(draw(to="hand", seat=s["seatIndex"], hand=h["handIndex"]))
            h2["cards"].append(draw(to="hand", seat=s["seatIndex"], hand=h2["handIndex"]))
            if not aces:
                settle_draw(h)
                settle_draw(h2)
        else:
            error = f"unknown decision {t}"
            break
        if h["done"]:
            active = nxt()
        if t == "split" and not h["done"] and not s["hands"][1]["done"]:
            active = (s["seatIndex"], 1)
    if not error and active:
        error = "the round ended with a hand still to play"
    events.append({"kind": "reveal", "card": dealer[1]})
    if not all(h["busted"] for s in seats for h in s["hands"]):
        while hand_value(dealer)[0] < 17:
            dealer.append(draw(to="dealer"))
    dv = hand_value(dealer)[0]
    dealer_bj = len(dealer) == 2 and dv == 21
    up = dealer[0]
    win = 0
    seat_out = []
    for s in seats:
        hands = []
        for h in s["hands"]:
            v = hand_value(h["cards"])[0]
            outcome, payout = "lose", 0
            if h["busted"]:
                outcome = "bust"
            elif h["blackjack"]:
                if dealer_bj:
                    outcome, payout = "push", h["wager"]
                else:
                    outcome, payout = "blackjack", h["wager"] + (h["wager"] * 3) // 2
            elif dealer_bj:
                if h["doubled"] and value_of(up) == 10:
                    payout = h["bet"]
            elif h["charlie"] or dv > 21 or v > dv:
                outcome, payout = "win", h["wager"] * 2
            elif v == dv:
                outcome, payout = "push", h["wager"]
            win += payout
            hands.append({"cards": list(h["cards"]), "total": v, "outcome": outcome, "bet": h["bet"], "wager": h["wager"], "payout": payout,
                          "doubled": h["doubled"], "split": h["fromSplit"], "blackjack": h["blackjack"], "busted": h["busted"], "charlie": h["charlie"]})
        pp = side(s["playerPair"], pair_type(s["initial"]), "playerPair")
        p3 = side(s["plus3"], plus3_type(s["initial"], up), "twentyOnePlusThree")
        win += (pp["payout"] if pp else 0) + (p3["payout"] if p3 else 0)
        seat_out.append({"seat": s["seatIndex"], "hands": hands, "playerPair": pp, "twentyOnePlusThree": p3})
    dp = side(bets.get("dealerPair") or 0, pair_type(dealer), "dealerPair")
    if dp:
        win += dp["payout"]
    win += sum(x["amount"] * 3 if dealer_bj else 0 for x in insurance)
    events.append({"kind": "settle"})
    out = {"cards": shoe[:at], "shoe": shoe, "used": at, "stake": stake, "win": win, "insurance": insurance,
           "dealer": {"cards": list(dealer), "total": dv, "busted": dv > 21, "blackjack": dealer_bj},
           "seats": seat_out, "dealerPair": dp, "events": events}
    if error:
        out["error"] = error
    return out


def compare(recorded, c):
    diffs = []

    def same(what, a, b):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})

    same("cards dealt, in order", recorded.get("cards"), c["cards"])
    same("dealer cards", (recorded.get("dealer") or {}).get("cards"), c["dealer"]["cards"])
    same("stake", recorded.get("stake"), c["stake"])
    same("win", recorded.get("win"), c["win"])
    for s in recorded.get("seats") or []:
        cs = next((x for x in c["seats"] if x["seat"] == s["seat"]), None)
        for i, h in enumerate(s.get("hands") or []):
            ch = cs["hands"][i] if cs and i < len(cs["hands"]) else None
            same(f"seat {s['seat'] + 1}, hand {i + 1}: outcome", h.get("outcome"), ch and ch["outcome"])
            same(f"seat {s['seat'] + 1}, hand {i + 1}: paid", h.get("payout"), ch and ch["payout"])
    return diffs
