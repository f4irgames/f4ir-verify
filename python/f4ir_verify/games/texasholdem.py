"""F4IR Texas Hold'em (see verify/js/games/texasholdem.mjs). The game counts currency units rounded to the cent with
JavaScript's arithmetic; this file does the same (js_round, the same order of additions), so results match exactly."""
from ..fair import HmacRng, shuffle, js_round

ID, NAME = "texasholdem", "F4IR Texas Hold'em"
RANKS, SUITS = "23456789TJQKA", "cdhs"
HANDS = ["high card", "pair", "two pair", "trips", "straight", "flush", "full house", "quads", "straight flush", "royal flush"]
PAIR, TRIPS, STRAIGHT, FLUSH, FULL_HOUSE, QUADS, STRAIGHT_FLUSH, ROYAL = 1, 3, 4, 5, 6, 7, 8, 9
RAISE = {"preflop": 3, "flop": 2, "river": 1}
ODDS_WIN = {ROYAL: 500, STRAIGHT_FLUSH: 50, QUADS: 10, FULL_HOUSE: 3, FLUSH: 1.5, STRAIGHT: 1}
BAD_BEAT = {STRAIGHT_FLUSH: 500, QUADS: 50, FULL_HOUSE: 10, FLUSH: 8, STRAIGHT: 5}
TRIPS_PLUS = {ROYAL: 100, STRAIGHT_FLUSH: 40, QUADS: 30, FULL_HOUSE: 8, FLUSH: 6, STRAIGHT: 5, TRIPS: 3}
POCKET_BONUS = {"aces": 30, "aceFaceSuited": 20, "aceFace": 10, "pair": 5}


def card_name(c): return RANKS[c >> 2] + SUITS[c & 3]
def r2(x): return js_round(x * 100) / 100
def cents(x): return js_round(x * 100)


def pack(cat, ks):
    v = cat
    for i in range(5):
        v = v * 16 + (ks[i] if i < len(ks) else 0)
    return v


def category(v): return v // 1048576


def straight_high(mask):
    for hi in range(12, 3, -1):
        m = 0x1F << (hi - 4)
        if mask & m == m:
            return hi
    return 3 if mask & 0x100F == 0x100F else -1


def best(cards):
    counts, suit_mask, suit_count, mask = [0] * 13, [0] * 4, [0] * 4, 0
    for c in cards:
        r, s = c >> 2, c & 3
        counts[r] += 1
        suit_mask[s] |= 1 << r
        suit_count[s] += 1
        mask |= 1 << r
    flush_suit = -1
    for s in range(4):
        if suit_count[s] >= 5:
            flush_suit = s
    if flush_suit >= 0:
        sh = straight_high(suit_mask[flush_suit])
        if sh == 12:
            return pack(ROYAL, [12])
        if sh >= 0:
            return pack(STRAIGHT_FLUSH, [sh])
    quads, trips, pairs, singles = [], [], [], []
    for r in range(12, -1, -1):
        n = counts[r]
        if n == 4: quads.append(r)
        elif n == 3: trips.append(r)
        elif n == 2: pairs.append(r)
        elif n == 1: singles.append(r)
    if quads:
        return pack(QUADS, [quads[0], max(trips + pairs + singles + quads[1:] + [-1])])
    if trips and (len(trips) > 1 or pairs):
        return pack(FULL_HOUSE, [trips[0], max(trips[1] if len(trips) > 1 else -1, pairs[0] if pairs else -1)])
    if flush_suit >= 0:
        ks = [r for r in range(12, -1, -1) if suit_mask[flush_suit] & (1 << r)][:5]
        return pack(FLUSH, ks)
    sh = straight_high(mask)
    if sh >= 0:
        return pack(STRAIGHT, [sh])
    if trips:
        return pack(TRIPS, [trips[0]] + sorted(pairs + singles, reverse=True)[:2])
    if len(pairs) >= 2:
        return pack(2, [pairs[0], pairs[1], sorted(pairs[2:] + singles, reverse=True)[0]])
    if len(pairs) == 1:
        return pack(PAIR, [pairs[0]] + singles[:3])
    return pack(0, singles[:5])


def pocket_kind(p):
    a, b = p
    ra, rb, suited = a >> 2, b >> 2, (a & 3) == (b & 3)
    if ra == rb:
        return "aces" if ra == 12 else "pair"
    hi, lo = max(ra, rb), min(ra, rb)
    return ("aceFaceSuited" if suited else "aceFace") if hi == 12 and lo >= 9 else None


def recompute(proof, trace=None):
    f, inp = proof["fair"], proof["input"]
    d = shuffle(list(range(52)), HmacRng(f["server_seed"], f["client_seed"], f["nonce"], trace))
    player, dealer, board = [d[0], d[2]], [d[1], d[3]], d[4:9]
    events = [{"kind": "card", "card": card_name(d[0]), "index": 0, "to": "player"}, {"kind": "card", "card": card_name(d[1]), "index": 1, "to": "dealer", "down": True},
              {"kind": "card", "card": card_name(d[2]), "index": 2, "to": "player"}, {"kind": "card", "card": card_name(d[3]), "index": 3, "to": "dealer", "down": True}]
    ante = r2(inp["bets"]["ante"] / 100)
    trips = r2((inp["bets"].get("trips") or 0) / 100)
    pocket = r2((inp["bets"].get("pocket") or 0) / 100)
    b = {"ante": ante, "odds": ante, "trips": trips, "pocket": pocket, "raise": 0}
    stage, raise_at, folded, error = "preflop", None, False, None
    for a in inp.get("actions") or []:
        allowed = ["check", "raise"] if stage in ("preflop", "flop") else ["fold", "raise"] if stage == "river" else []
        if a not in allowed:
            error = f"{a} is not possible on the {stage}"
            break
        events.append({"kind": "action", "action": a, "stage": stage})
        if a == "raise":
            b["raise"] = r2(RAISE[stage] * ante)
            raise_at, stage = stage, "done"
        elif a == "fold":
            folded, stage = True, "done"
        else:
            if stage == "preflop":
                events += [{"kind": "card", "card": card_name(c), "index": 4 + i, "to": "board"} for i, c in enumerate(board[:3])]
            else:
                events += [{"kind": "card", "card": card_name(c), "index": 7 + i, "to": "board"} for i, c in enumerate(board[3:])]
            stage = "flop" if stage == "preflop" else "river"
    if not error and stage != "done":
        error = "the hand did not end"
    shown = sum(1 for e in events if e.get("to") == "board")
    events += [{"kind": "card", "card": card_name(c), "index": 4 + shown + i, "to": "board"} for i, c in enumerate(board[shown:])]
    events.append({"kind": "reveal", "cards": [card_name(c) for c in dealer]})
    pv, dv = best(player + board), best(dealer + board)
    pc, dc = category(pv), category(dv)

    def line(stake, mult, outcome): return {"stake": stake, "pay": r2(stake * (1 + mult)), "outcome": outcome}
    def lose(stake): return {"stake": stake, "pay": 0, "outcome": "lose" if stake else "none"}
    def push(stake): return {"stake": stake, "pay": stake, "outcome": "push"}

    qualifies = dc >= PAIR
    res = {}
    if folded:
        winner = "fold"
        res["ante"], res["odds"], res["raise"] = lose(b["ante"]), lose(b["odds"]), lose(0)
    else:
        winner = "player" if pv > dv else "dealer" if pv < dv else "tie"
        if winner == "tie":
            res["ante"], res["odds"], res["raise"] = push(b["ante"]), push(b["odds"]), push(b["raise"])
        elif winner == "player":
            res["ante"] = line(b["ante"], 1, "win") if qualifies else push(b["ante"])
            res["raise"] = line(b["raise"], 1, "win")
            res["odds"] = line(b["odds"], ODDS_WIN[pc], "win") if pc in ODDS_WIN else push(b["odds"])
        else:
            res["ante"] = lose(b["ante"]) if qualifies else push(b["ante"])
            res["raise"] = lose(b["raise"])
            res["odds"] = line(b["odds"], BAD_BEAT[pc], "badBeat") if pc in BAD_BEAT else lose(b["odds"])
    res["trips"] = (line(b["trips"], TRIPS_PLUS[pc], "win") if pc in TRIPS_PLUS else lose(b["trips"])) if b["trips"] else {"stake": 0, "pay": 0, "outcome": "none"}
    pk = pocket_kind(player)
    res["pocket"] = (line(b["pocket"], POCKET_BONUS[pk], "win") if pk else lose(b["pocket"])) if b["pocket"] else {"stake": 0, "pay": 0, "outcome": "none"}
    stake = r2(b["ante"] + b["odds"] + b["raise"] + b["trips"] + b["pocket"])
    total_pay = 0
    for x in res.values():
        total_pay = total_pay + x["pay"]
    pay = r2(total_pay)
    events.append({"kind": "settle"})
    out = {"cards": {"player": [card_name(c) for c in player], "dealer": [card_name(c) for c in dealer], "board": [card_name(c) for c in board]},
           "deck": [card_name(c) for c in d], "used": 9, "winner": winner, "qualifies": qualifies, "raiseAt": raise_at, "folded": folded,
           "pocketKind": pk, "playerHand": HANDS[pc], "dealerHand": HANDS[dc],
           "outcomes": {k: v["outcome"] for k, v in res.items()},
           "bets": {k: {"stake": cents(v["stake"]), "returned": cents(v["pay"]), "outcome": v["outcome"]} for k, v in res.items()},
           "stake": cents(stake), "win": cents(pay), "events": events}
    if error:
        out["error"] = error
    return out


def compare(recorded, c):
    diffs = []
    rc = recorded.get("cards") or {}
    for what, a, b in (("player cards", rc.get("player"), c["cards"]["player"]), ("dealer cards", rc.get("dealer"), c["cards"]["dealer"]),
                       ("board", rc.get("board"), c["cards"]["board"]), ("winner", recorded.get("winner"), c["winner"]),
                       ("results per bet", recorded.get("outcomes"), c["outcomes"]), ("stake", recorded.get("stake"), c["stake"]), ("win", recorded.get("win"), c["win"])):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})
    return diffs
