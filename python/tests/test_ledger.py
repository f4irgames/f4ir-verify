"""The Python round ledger against the same vectors as the JavaScript one (verify/vectors/ledger.json)."""
import json
import os
import unittest

from f4ir_verify import ledger as L

VEC = os.path.join(os.path.dirname(__file__), "..", "..", "vectors")


def vectors():
    with open(os.path.join(VEC, "ledger.json"), encoding="utf-8") as f:
        return json.load(f)


class Ledger(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.v = vectors()
        cls.leaves = [x["leaf"] for x in cls.v["leaves"]]

    def test_rfc6962_roots(self):
        inputs = ["", "00", "10", "2021", "3031", "40414243", "5051525354555657", "606162636465666768696a6b6c6d6e6f"]
        import hashlib
        leaves = [hashlib.sha256(b"\x00" + bytes.fromhex(h)).hexdigest() for h in inputs]
        self.assertEqual(L.root_hex(leaves, 1), "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d")
        self.assertEqual(L.root_hex(leaves), "5dc9da79a70659a9ad559cb701ded9a2ab9d823aad2f4960cfe370eff4604328")
        self.assertEqual(L.root_hex([]), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")

    def test_canonical_json(self):
        for c in self.v["canonical"]:
            self.assertEqual(L.canonical(c["value"]), c["canonical"])

    def test_leaf_hashes_of_real_proofs(self):
        for p, l in zip(self.v["proofs"], self.v["leaves"]):
            self.assertEqual(L.leaf_hash(p), l["leaf"], p["proof"])

    def test_roots(self):
        for n, r in enumerate(self.v["roots"], start=1):
            self.assertEqual(L.root_hex(self.leaves, n), r)

    def test_inclusion(self):
        for c in self.v["inclusion"]:
            m, n = c["m"], c["n"]
            self.assertEqual(L.inclusion_proof(self.leaves, m, n), c["path"])
            root = self.v["roots"][n - 1]
            self.assertTrue(L.verify_inclusion(self.leaves[m], m, n, c["path"], root))
            if n > 1:
                self.assertFalse(L.verify_inclusion(self.leaves[(m + 1) % n], m, n, c["path"], root))
            if c["path"]:
                bad = list(c["path"])
                bad[-1] = "00" * 32
                self.assertFalse(L.verify_inclusion(self.leaves[m], m, n, bad, root))

    def test_consistency(self):
        for c in self.v["consistency"]:
            m, n = c["m"], c["n"]
            self.assertEqual(L.consistency_proof(self.leaves, m, n), c["path"])
            r1, r2 = self.v["roots"][m - 1], self.v["roots"][n - 1]
            self.assertTrue(L.verify_consistency(m, n, r1, r2, c["path"]))
            if m < n:
                self.assertFalse(L.verify_consistency(m, n, "11" * 32, r2, c["path"]))

    def test_checkpoints(self):
        prev = L.ZERO_HASH
        for c in self.v["checkpoints"]:
            cp = c["checkpoint"]
            self.assertEqual(L.checkpoint_body(cp), c["body"])
            self.assertEqual(L.checkpoint_hash(cp), c["hash"])
            self.assertEqual(cp["prev"], prev)
            self.assertEqual(cp["root"], self.v["roots"][cp["size"] - 1])
            prev = c["hash"]
            ok = L.verify_checkpoint_signature(cp, self.v["key"])
            if ok is None:
                self.skipTest("cryptography not installed: signatures not checked")
            self.assertTrue(ok)
            self.assertFalse(L.verify_checkpoint_signature(dict(cp, size=cp["size"] - 1), self.v["key"]))

    def test_anchor_log(self):
        a = self.v["anchor_log"]
        got = L.parse_anchor_log(a["log"])
        self.assertEqual((got["seq"], got["checkpoint"], got["size"], got["block"]), (a["seq"], a["checkpoint"], a["size"], a["block"]))
        self.assertIsNone(L.parse_anchor_log(dict(a["log"], topics=["0x" + "00" * 32, a["log"]["topics"][1]])))


if __name__ == "__main__":
    unittest.main()
