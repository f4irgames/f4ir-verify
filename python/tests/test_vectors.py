"""The Python library against the same test vectors as the JavaScript one (made with the games' own code)."""
import copy
import hashlib
import hmac
import json
import os
import random
import unittest

from f4ir_verify import verify_proof, GAMES, HmacRng, check_seeds, hash_seed
from f4ir_verify.games import blackjack, jacksorbetter, texasholdem

VEC = os.path.join(os.path.dirname(__file__), "..", "..", "vectors")


def vectors(name):
    with open(os.path.join(VEC, name + ".json"), encoding="utf-8") as f:
        return json.load(f)


class Vectors(unittest.TestCase):
    def test_every_vector(self):
        for game in GAMES:
            items = vectors(game)
            self.assertGreaterEqual(len(items), 200)
            for p in items:
                r = verify_proof(p)
                self.assertTrue(r["ok"], f"{game} {p['proof']}: {r['checks']} {r['differences'][:2]} {r['error']}")

    def test_crafted_shoes(self):
        for x in vectors("blackjack-shoes"):
            c = blackjack.recompute({"input": {"bets": x["bets"], "actions": x["actions"]}}, shoe=x["shoe"])
            self.assertEqual(blackjack.compare(x["recorded"], c), [])

    def test_evaluators(self):
        e = vectors("evaluators")
        for x in e["jacksorbetter"]:
            self.assertEqual(jacksorbetter.evaluate(x["cards"]), x["hand"])
        for x in e["texasholdem"]:
            self.assertEqual(texasholdem.best(x["cards"]), x["value"])

    def test_tampered(self):
        p = copy.deepcopy(vectors("baccarat")[3])
        p["recorded"]["win"] += 100
        r = verify_proof(p)
        self.assertFalse(r["ok"])
        self.assertTrue(any(d["what"] == "win" for d in r["differences"]))
        p = copy.deepcopy(vectors("blackjack")[3])
        p["fair"]["server_seed"] = "0" * 64
        self.assertFalse(verify_proof(p)["checks"]["key_matches_hash"])
        p = copy.deepcopy(vectors("craps")[3])
        p["fair"]["server_seed"] = None
        self.assertIn("seed in use", verify_proof(p)["error"])

    def test_rng_against_hmac(self):
        rnd = random.Random(7)
        for _ in range(50):
            s, c, n = "%064x" % rnd.getrandbits(256), "client✓", rnd.randrange(10000)
            r = HmacRng(s, c, n)
            d = hmac.new(s.encode(), f"{c}:{n}:0".encode(), hashlib.sha256).digest()
            self.assertEqual(r.next_uint32(), int.from_bytes(d[:4], "big"))
        k = "ab" * 32
        self.assertEqual(hash_seed(k), hashlib.sha256(k.encode()).hexdigest())
        self.assertTrue(check_seeds({"server_seed": k, "server_seed_hash": hash_seed(k), "nonce": 1})["ok"])


if __name__ == "__main__":
    unittest.main()
