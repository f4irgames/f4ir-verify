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
npm test                                          # node --test test/vectors.test.mjs
cd python && python -m unittest tests.test_vectors -v
```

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
