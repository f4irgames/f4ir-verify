# f4ir-verify

Check any round of an F4IR table game yourself, from its public proof alone. No account, no API key, nothing
installed beyond Node.js or Python.

Every round dealt at F4IR (Blackjack, Prime European Roulette, Baccarat, Baccarat Pro, Texas Hold'em, Jacks or
Better, Craps), by a player or an AI agent, gets a public proof once its server seed is revealed. A proof holds
the seeds, the bets and the decisions, and what the casino recorded. It never names the player. This library
plays the round again from the seeds with the game's rules and says whether the record follows.

The public verifier (`verify.f4ir.games`) serves the proofs and runs this same library in your browser, with a
visual replay of the table. This repository is the library itself, so you can check rounds without trusting our
pages, and read exactly how every card, number and die is produced.

## The checks

| Check | What it proves |
|---|---|
| `key_matches_hash` | SHA-256 of the revealed server seed is the hash shown **before** the round: the seed was fixed in advance. |
| `links_to_commitment` | (seed chains) That hash, hashed `nonce` more times, gives the chain's commitment, published before the chain's first round. `null` for seed pairs. |
| `outcome_matches` | Played again from the seeds, every card, number, die and payment equals the record. |
| `rules_followed` | Every bet and decision was one the rules allow at that point. |

`ok` is true when all of them pass. `differences` lists what the record says that the seeds do not give.

## The recipe

```
random numbers  HMAC-SHA256(key = server seed, message = "<client seed>:<nonce>:<cursor>"), cursor 0, 1, 2 ...
                each digest gives eight 32-bit numbers (big-endian), used in order
int(n)          numbers at or above floor(2^32 / n) * n are skipped (no bias); the result is the number mod n
shuffle         Fisher-Yates from the last position down: position i swaps with int(i + 1)
seed chains     L(k) = sha256(L(k-1)); commitment L(N); the round with nonce n uses the key L(N-1-n)
```

Hashes are of the seed as text (UTF-8), lowercase hex. Each game's rules are in `js/games/<game>.mjs` and
`python/f4ir_verify/games/<game>.py`, with the deal order written at the top of each file.

## JavaScript (Node 18+ or any modern browser, no dependencies)

```js
import { verifyProof } from './js/index.mjs';

const proof = await (await fetch('https://verify.f4ir.games/proof/<proof id>')).json();
const r = verifyProof(proof);
console.log(r.ok, r.checks, r.differences);
```

`verifyProof(proof, { trace: [] })` also records every HMAC block and every random number used (the replay's
"show the maths").

## Python 3.10+ (standard library only)

```
cd python
python -m f4ir_verify <proof id>                 # fetched from verify.f4ir.games
python -m f4ir_verify proof.json                 # a proof saved as a file (or a JSON list of proofs)
F4IR_VERIFY_URL=http://127.0.0.1:8190 python -m f4ir_verify <proof id>    # another verifier
```

Exit code 0: every proof checked out; 1: at least one did not; 3: a round's seed is still in use.

```python
from f4ir_verify import verify_proof
r = verify_proof(proof)        # same answer as the JavaScript library
```

## Test vectors

`vectors/*.json` are proofs made with the F4IR games' own server code, including crafted shoes for the rare cases
(ten-card charlie, split aces, insurance with a split and a double). Both libraries must verify all of them, and the
JavaScript tests also check the random numbers against an independent implementation on `node:crypto`:

```
npm test                                          # node --test test/*.test.mjs
cd python && python -m unittest tests.test_vectors tests.test_ledger -v
```

## The round ledger (since 1.1.0)

Checking one round proves it was fair. The ledger proves the casino cannot change, drop or reorder a round after it
was published, so nobody has to trust that the proof served today is the one published back then.

* Every published proof is a leaf of an append-only Merkle tree built exactly as Certificate Transparency builds its
  logs (RFC 6962 / RFC 9162 section 2.1): leaf = `SHA-256(0x00 || canonical JSON of the proof)` (keys sorted at every
  level, no whitespace), node = `SHA-256(0x01 || left || right)`.
* Every hour with new rounds the casino signs a checkpoint `{ v, log, seq, size, root, prev, time }` with its Ed25519
  key (`sig`). `prev` is the hash of the checkpoint before, so checkpoints form a chain. A checkpoint's hash is
  `SHA-256` of the canonical JSON of those seven fields.
* Every six hours the newest checkpoint's hash is written to the F4IR anchor contract on Arbitrum, as the event
  `Anchored(uint64 indexed seq, bytes32 checkpoint, uint64 size)`. Only the casino's anchoring wallet may anchor, and
  never an older checkpoint or a smaller tree. Once it is on chain, nobody (F4IR included) can change it.

```js
import { leafHash, verifyInclusion, checkpointHash, verifyCheckpointSignature, fetchAnchor } from 'f4ir-verify/ledger';
const base = 'https://verify.f4ir.games';
const proof = await (await fetch(`${base}/proof/${id}`)).json();
const inc = await (await fetch(`${base}/ledger/inclusion/${id}`)).json();      // leaf index, audit path, checkpoint, anchor
const { key, anchoring } = await (await fetch(`${base}/ledger`)).json();
const cp = inc.checkpoint;
verifyInclusion(leafHash(proof), inc.leaf_index, cp.size, inc.path, cp.root);   // the round is in the checkpoint
await verifyCheckpointSignature(cp, key.public);                                // the casino signed it
const onChain = await fetchAnchor(anchoring.rpc, anchoring.contract, inc.anchor.seq, inc.anchor.block);
onChain.checkpoint === checkpointHash(cp);                                      // asked of the chain, not of the casino
```

```
python -m f4ir_verify --ledger <proof id>     # the same checks; the signature needs: pip install cryptography
```

`verifyConsistency` / `verify_consistency` check that a later checkpoint only added rounds to an earlier one
(`/ledger/consistency?from=<seq>&to=<seq>`). The verifier's ledger routes: `/ledger`, `/ledger/inclusion/<id>`,
`/ledger/checkpoints`, `/ledger/consistency`, `/ledger/anchors`. The anchor contract (compare it with the one the verifier names):

| Network | Contract | Anchoring wallet | Since |
|---|---|---|---|
| Arbitrum Sepolia (test network, chain 421614) | [`0xc25bca4ca3b0558e4952037f774efce204176d03`](https://sepolia.arbiscan.io/address/0xc25bca4ca3b0558e4952037f774efce204176d03) | `0xB12C783b8E7278204A3F114fC6383bf586f0166B` | 5 December 2026 |

Its deployed code is the F4IR anchor contract compiled with solc 0.8.28 (optimizer 200 runs, EVM `paris`); the only
difference from the compiled code is the anchoring wallet, which the contract holds as an immutable. `vectors/ledger.json` holds canonical
JSON of tricky values, leaf hashes of real proofs, roots, inclusion and consistency proofs and checkpoints signed with a
fixed **test** key; both libraries pass all of it.

## Proof format (version 1)

```
{ v: 1, proof, game, kind?, hand?, time, channel: "player" | "agent", session?, math,
  fair: { server_seed, server_seed_hash, client_seed, nonce, chain?, chain_length? },
  input: { bets and decisions },
  recorded: { what the game recorded } }
```

Money is in cents. `proof` and `session` are opaque ids (an HMAC of the round or of the agent mandate with a key
that never leaves the casino): they link a session's rounds together, never to an account. A round whose seed is
still in use is answered with `status: "seed_in_use"` and no seed, bets or result.

## The public verifier's API

Every proof is public at `https://verify.f4ir.games/proof/<proof id>` (JSON, never changes once published).
`/verify/<id>` is the server's own check with this library, `/replay/<id>` the visual replay, `/session/<id>` an
agent session, and `POST /mcp` a public MCP server (`verify_round`, `replay_round`, `get_proof`, `recent_rounds`,
`verify_session`) for AI agents. No sign-in, no cookies.

## Reporting a problem

A round that does not verify, or a mistake in the rules here: open an issue. A security problem: please use
GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") instead of a public issue.

## Licence

Apache License 2.0 (see `LICENSE` and `NOTICE`): use it, embed it in your own checker, fork it.
