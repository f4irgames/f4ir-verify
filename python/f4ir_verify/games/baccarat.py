"""F4IR Baccarat (see verify/js/games/baccarat.mjs)."""
from ..fair import HmacRng, shuffle

ID, NAME, DECKS = "baccarat", "F4IR Baccarat", 8
RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K"]
SUITS = ["s", "h", "d", "c"]
VALUE = {"A": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7, "8": 8, "9": 9, "T": 0, "J": 0, "Q": 0, "K": 0}
PAYS = {"PLAYER": (2, 1), "BANKER": (39, 20), "TIE": (9, 1), "PLAYER_PAIR": (12, 1), "BANKER_PAIR": (12, 1), "SMALL": (5, 2),
        "BIG": (77, 50), "LUCKY_SIX_2": (13, 1), "LUCKY_SIX_3": (21, 1)}


def value(c): return VALUE[c[0]]
def make_shoe(): return [r + s for _ in range(DECKS) for s in SUITS for r in RANKS]
def total(cards): return sum(value(c) for c in cards) % 10
def pay(s, nd): return (s * nd[0]) // nd[1]


def banker_draws(t, third):
    if t <= 2:
        return True
    if third is None:
        return t <= 5
    v = value(third)
    return {3: v != 8, 4: 2 <= v <= 7, 5: 4 <= v <= 7, 6: v in (6, 7)}.get(t, False)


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

    player, banker = [], []
    player.append(nxt("player")); banker.append(nxt("banker")); player.append(nxt("player")); banker.append(nxt("banker"))
    pt, bt = total(player), total(banker)
    natural = pt >= 8 or bt >= 8
    third = None
    if not natural:
        if pt <= 5:
            third = nxt("player"); player.append(third); pt = total(player)
        if banker_draws(bt, third):
            banker.append(nxt("banker")); bt = total(banker)
    winner = "PLAYER" if pt > bt else "BANKER" if bt > pt else "TIE"
    pp, bp = player[0][0] == player[1][0], banker[0][0] == banker[1][0]
    n = len(player) + len(banker)
    wins, stake, win, error = {}, 0, 0, None
    for t, s in (proof["input"].get("bets") or {}).items():
        r = 0
        if t == "PLAYER": r = s if winner == "TIE" else pay(s, PAYS["PLAYER"]) if winner == "PLAYER" else 0
        elif t == "BANKER": r = s if winner == "TIE" else pay(s, PAYS["BANKER"]) if winner == "BANKER" else 0
        elif t == "TIE": r = pay(s, PAYS["TIE"]) if winner == "TIE" else 0
        elif t == "PLAYER_PAIR": r = pay(s, PAYS["PLAYER_PAIR"]) if pp else 0
        elif t == "BANKER_PAIR": r = pay(s, PAYS["BANKER_PAIR"]) if bp else 0
        elif t == "SMALL": r = pay(s, PAYS["SMALL"]) if n == 4 else 0
        elif t == "BIG": r = pay(s, PAYS["BIG"]) if n >= 5 else 0
        elif t == "LUCKY_SIX": r = pay(s, PAYS["LUCKY_SIX_2"] if len(banker) == 2 else PAYS["LUCKY_SIX_3"]) if winner == "BANKER" and bt == 6 else 0
        else: error = f"unknown bet {t}"
        wins[t] = r
        stake += s
        win += r
    events.append({"kind": "settle"})
    out = {"cards": shoe[:i], "shoe": shoe, "used": i, "player": player, "banker": banker, "playerTotal": pt, "bankerTotal": bt, "winner": winner,
           "natural": natural, "playerPair": pp, "bankerPair": bp, "wins": wins, "stake": stake, "win": win, "events": events}
    if error:
        out["error"] = error
    return out


def compare(recorded, c):
    diffs = []
    for what, a, b in (("cards dealt, in order", recorded.get("cards"), c["cards"]), ("winner", recorded.get("winner"), c["winner"]),
                       ("player total", recorded.get("playerTotal"), c["playerTotal"]), ("banker total", recorded.get("bankerTotal"), c["bankerTotal"]),
                       ("returns per bet", recorded.get("wins"), c["wins"]), ("stake", recorded.get("stake"), c["stake"]), ("win", recorded.get("win"), c["win"])):
        if a != b:
            diffs.append({"what": what, "recorded": a, "computed": b})
    return diffs
