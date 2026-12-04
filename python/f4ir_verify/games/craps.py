"""F4IR Craps (see verify/js/games/craps.mjs): two dice per roll from the roll's own seeds, then the table settled
by the game's rules; also checks that the table rolled is one the rules allow after the roll before."""
from ..fair import HmacRng

ID, NAME = "craps", "F4IR Craps"
SLOTS = 68
NUMBERS = [4, 5, 6, 8, 9, 10]
PASS, DONT_PASS, BIG8, BIG6, FIELD, COME, DONT_COME = 0, 1, 2, 3, 4, 5, 6
COME_POINT = {4: 7, 5: 8, 6: 9, 8: 10, 9: 11, 10: 12}
PLACE_WIN = {4: 13, 5: 16, 6: 19, 8: 22, 9: 25, 10: 28}
PLACE_LOSE = {4: 14, 5: 17, 6: 20, 8: 23, 9: 26, 10: 29}
DONT_COME_POINT = {4: 15, 5: 18, 6: 21, 8: 24, 9: 27, 10: 30}
ANY_CRAPS, ANY_7, HARD6, HARD10, HARD8, HARD4, ANY_3, ANY_2, ANY_12, ANY_11 = 31, 32, 33, 34, 35, 36, 37, 38, 39, 40
DONT_PASS_ODDS, PASS_ODDS = 41, 42
BUY = {4: 43, 5: 44, 6: 45, 8: 46, 9: 47, 10: 48}
LAY = {4: 49, 5: 50, 6: 51, 8: 52, 9: 53, 10: 54}
COME_ODDS = {4: 55, 5: 56, 6: 57, 8: 58, 9: 59, 10: 60}
DONT_COME_ODDS = {4: 61, 5: 62, 6: 63, 8: 64, 9: 65, 10: 66}
HORN = 67
ODDS_PASS = {4: (2, 1), 5: (3, 2), 6: (6, 5), 8: (6, 5), 9: (3, 2), 10: (2, 1)}
ODDS_DONT = {4: (1, 2), 5: (2, 3), 6: (5, 6), 8: (5, 6), 9: (2, 3), 10: (1, 2)}
PLACE_WIN_ODDS = {4: (9, 5), 5: (7, 5), 6: (7, 6), 8: (7, 6), 9: (7, 5), 10: (9, 5)}
PLACE_LOSE_ODDS = {4: (5, 11), 5: (5, 8), 6: (4, 5), 8: (4, 5), 9: (5, 8), 10: (5, 11)}
BUY_ODDS, LAY_ODDS = ODDS_PASS, ODDS_DONT
HARD_ODDS = {4: (7, 1), 6: (9, 1), 8: (9, 1), 10: (7, 1)}
VIG_PCT, ODDS_MULTIPLIER = 5, 3


def mul_div(stake, nd): return (stake * nd[0]) // nd[1]
def vig(stake): return -((-stake * VIG_PCT) // 100)  # ceiling


def rules_check(state, incoming):
    point = state.get("point") or 0
    prev = state.get("bets") or [0] * SLOTS
    out = [int(v or 0) for v in incoming]

    def fix(i, v):
        out[i] = v

    if point:
        fix(PASS, prev[PASS])
        fix(DONT_PASS, min(out[DONT_PASS], prev[DONT_PASS]))
    for n in NUMBERS:
        fix(COME_POINT[n], prev[COME_POINT[n]])
        fix(DONT_COME_POINT[n], min(out[DONT_COME_POINT[n]], prev[DONT_COME_POINT[n]]))

    def odds_cap(odds, base, on):
        fix(odds, min(out[odds], ODDS_MULTIPLIER * out[base]) if on and out[base] > 0 else 0)

    odds_cap(PASS_ODDS, PASS, bool(point))
    odds_cap(DONT_PASS_ODDS, DONT_PASS, bool(point))
    for n in NUMBERS:
        odds_cap(COME_ODDS[n], COME_POINT[n], True)
        odds_cap(DONT_COME_ODDS[n], DONT_COME_POINT[n], True)
    return out


def resolve_roll(point0, bets, d1, d2):
    t, hard = d1 + d2, d1 == d2
    P = point0 or 0
    come_out = P == 0
    nxt = list(bets)
    decisions = []
    acc = {"payout": 0, "refunds": 0, "net": 0}
    point, change = P, False
    if come_out:
        if t in NUMBERS:
            point, change = t, True
    elif t == P or t == 7:
        point, change = 0, True

    def win(i, amount, stays=False):
        stake = bets[i]
        if not stake:
            return
        amount = max(0, amount)
        acc["net"] += amount
        if stays:
            acc["payout"] += amount
        else:
            acc["payout"] += stake + amount
            nxt[i] = 0
        decisions.append({"id": i, "stake": stake, "ret": stake + amount, "how": "win"})

    def lose(i):
        stake = bets[i]
        if not stake:
            return
        nxt[i] = 0
        decisions.append({"id": i, "stake": stake, "ret": 0, "how": "lose"})

    def push(i, decided=True):
        stake = bets[i]
        if not stake:
            return
        nxt[i] = 0
        acc["refunds"] += stake
        if decided:
            decisions.append({"id": i, "stake": stake, "ret": stake, "how": "push"})

    if bets[PASS]:
        if come_out:
            if t in (7, 11): win(PASS, bets[PASS])
            elif t in (2, 3, 12): lose(PASS)
        elif t == P: win(PASS, bets[PASS])
        elif t == 7: lose(PASS)
    if bets[PASS_ODDS]:
        if come_out: push(PASS_ODDS, False)
        elif t == P: win(PASS_ODDS, mul_div(bets[PASS_ODDS], ODDS_PASS[P]))
        elif t == 7: lose(PASS_ODDS)
    if bets[DONT_PASS]:
        if come_out:
            if t in (2, 3): win(DONT_PASS, bets[DONT_PASS])
            elif t == 12: push(DONT_PASS)
            elif t in (7, 11): lose(DONT_PASS)
        elif t == 7: win(DONT_PASS, bets[DONT_PASS])
        elif t == P: lose(DONT_PASS)
    if bets[DONT_PASS_ODDS]:
        if come_out: push(DONT_PASS_ODDS, False)
        elif t == 7: win(DONT_PASS_ODDS, mul_div(bets[DONT_PASS_ODDS], ODDS_DONT[P]))
        elif t == P: lose(DONT_PASS_ODDS)
    for n in NUMBERS:
        cp, co = COME_POINT[n], COME_ODDS[n]
        if bets[cp]:
            if t == n: win(cp, bets[cp])
            elif t == 7: lose(cp)
        if bets[co] and (t == n or t == 7):
            if come_out: push(co, False)
            elif t == n: win(co, mul_div(bets[co], ODDS_PASS[n]))
            else: lose(co)
        dcp, dco = DONT_COME_POINT[n], DONT_COME_ODDS[n]
        if bets[dcp]:
            if t == 7: win(dcp, bets[dcp])
            elif t == n: lose(dcp)
        if bets[dco]:
            if t == 7: win(dco, mul_div(bets[dco], ODDS_DONT[n]))
            elif t == n: lose(dco)
    if bets[COME] and not come_out:
        if t in (7, 11): win(COME, bets[COME])
        elif t in (2, 3, 12): lose(COME)
        else:
            nxt[COME_POINT[t]] += bets[COME]; nxt[COME] = 0
    if bets[DONT_COME] and not come_out:
        if t in (2, 3): win(DONT_COME, bets[DONT_COME])
        elif t == 12: push(DONT_COME)
        elif t in (7, 11): lose(DONT_COME)
        else:
            nxt[DONT_COME_POINT[t]] += bets[DONT_COME]; nxt[DONT_COME] = 0
    for n in NUMBERS:
        pw, pl = PLACE_WIN[n], PLACE_LOSE[n]
        if not come_out:
            if bets[pw]:
                if t == 7: lose(pw)
                elif t == n: win(pw, mul_div(bets[pw], PLACE_WIN_ODDS[n]), True)
            if bets[pl]:
                if t == 7: win(pl, mul_div(bets[pl], PLACE_LOSE_ODDS[n]))
                elif t == n: lose(pl)
        by, ly = BUY[n], LAY[n]
        if bets[by]:
            if t == 7: lose(by)
            elif t == n: win(by, mul_div(bets[by], BUY_ODDS[n]) - vig(bets[by]), True)
        if bets[ly]:
            if t == 7: win(ly, mul_div(bets[ly], LAY_ODDS[n]) - vig(bets[ly]))
            elif t == n: lose(ly)
    for n, hid in ((4, HARD4), (6, HARD6), (8, HARD8), (10, HARD10)):
        if not bets[hid] or come_out:
            continue
        if t == 7: lose(hid)
        elif t == n:
            if hard: win(hid, mul_div(bets[hid], HARD_ODDS[n]), True)
            else: lose(hid)
    if bets[BIG6]:
        if t == 7: lose(BIG6)
        elif t == 6: win(BIG6, bets[BIG6], True)
    if bets[BIG8]:
        if t == 7: lose(BIG8)
        elif t == 8: win(BIG8, bets[BIG8], True)

    def one(i, mult):
        if not bets[i]:
            return
        if mult > 0: win(i, mul_div(bets[i], (mult, 1)))
        else: lose(i)

    one(FIELD, 2 if t in (2, 12) else 1 if t in (3, 4, 9, 10, 11) else 0)
    one(ANY_7, 4 if t == 7 else 0)
    one(ANY_CRAPS, 7 if t in (2, 3, 12) else 0)
    one(ANY_2, 30 if t == 2 else 0)
    one(ANY_3, 15 if t == 3 else 0)
    one(ANY_11, 15 if t == 11 else 0)
    one(ANY_12, 30 if t == 12 else 0)
    if bets[HORN]:
        h = bets[HORN]
        if t in (2, 12): win(HORN, (h * 30) // 4 - (h - h // 4))
        elif t in (3, 11): win(HORN, (h * 15) // 4 - (h - h // 4))
        else: lose(HORN)
    return {"bets": nxt, "point": point, "changePoint": change, "payout": acc["payout"], "refunds": acc["refunds"], "netWin": acc["net"], "decisions": decisions}


def recompute(proof, trace=None):
    f, inp = proof["fair"], proof["input"]
    rng = HmacRng(f["server_seed"], f["client_seed"], f["nonce"], trace)
    d1 = rng.int(6) + 1
    d2 = rng.int(6) + 1
    point, carried, bets = inp.get("point") or 0, inp.get("carried"), inp.get("bets")
    if not isinstance(bets, list) or len(bets) != SLOTS:
        return {"error": "the table must list 68 stakes", "dice": [d1, d2], "total": d1 + d2, "events": []}
    legal = True
    if carried:
        legal = rules_check({"point": point, "bets": carried}, bets) == list(bets)
    r = resolve_roll(point, bets, d1, d2)
    out = {"dice": [d1, d2], "total": d1 + d2, "legal": legal, "point": point, "pointAfter": r["point"], "changePoint": r["changePoint"],
           "after": r["bets"], "decisions": r["decisions"], "payout": r["payout"], "refunds": r["refunds"], "netWin": r["netWin"],
           "events": [{"kind": "roll", "dice": [d1, d2]}, {"kind": "settle"}]}
    if not legal:
        out["error"] = "the table rolled is not one the rules allow after the roll before"
    return out


def compare(recorded, c):
    diffs = []
    for what, a, b in (("dice", recorded.get("dice"), c["dice"]), ("point after the roll", recorded.get("pointAfter"), c["pointAfter"]),
                       ("bets decided", recorded.get("decisions"), c["decisions"]), ("chips left on the table", recorded.get("after"), c["after"]),
                       ("paid", recorded.get("payout"), c["payout"]), ("returned without a decision", recorded.get("refunds"), c["refunds"])):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})
    return diffs
