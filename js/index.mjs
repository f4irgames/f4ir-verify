// f4ir-verify: check any round of an F4IR table game yourself, from its public proof alone.
//
//   import { verifyProof } from './index.mjs';
//   const r = verifyProof(proof);
//   r.ok            every check passed
//   r.checks        { key_matches_hash, links_to_commitment, outcome_matches, rules_followed }
//   r.computed      the round played again from the seeds, the bets and the decisions
//   r.differences   what the recorded round says that the seeds do not give ([] when none)
//
// A proof (format version 1; the verifier at verify.f4ir.games serves them, /proof/<id>):
//   { v: 1, proof, game, kind?, time, channel, session?, math,
//     fair: { server_seed, server_seed_hash, client_seed, nonce, chain?, chain_length? },
//     input: { ... bets and decisions ... }, recorded: { ... what the game recorded ... } }
// Money is in cents everywhere. Nothing in a proof names a player.
import { checkSeeds, hashSeed, HmacRng, shuffle } from './fair.mjs';
import * as blackjack from './games/blackjack.mjs';
import * as roulette from './games/roulette.mjs';
import * as baccarat from './games/baccarat.mjs';
import * as baccaratPro from './games/baccarat-pro.mjs';
import * as texasholdem from './games/texasholdem.mjs';
import * as jacksorbetter from './games/jacksorbetter.mjs';
import * as craps from './games/craps.mjs';

export const VERSION = '1.1.0'; // 1.1.0: the round ledger (ledger.mjs)
export const GAMES = { blackjack, roulette, baccarat, 'baccarat-pro': baccaratPro, texasholdem, jacksorbetter, craps };
export { checkSeeds, hashSeed, HmacRng, shuffle };

/**
 * Checks one proof. With trace: [] the random numbers used are recorded (every HMAC block and every draw).
 * @returns {{ ok: boolean, game: string, checks: object, computed: object | null, differences: object[], error: string | null }}
 */
export function verifyProof(proof, { trace = null } = {}) {
  const game = GAMES[proof && proof.game];
  if (!game) return { ok: false, game: proof && proof.game, checks: {}, computed: null, differences: [], error: `no rules for game ${proof && proof.game}` };
  const f = proof.fair || {};
  if (!f.server_seed) return { ok: false, game: proof.game, checks: { seed_revealed: false }, computed: null, differences: [], error: 'seed in use: this round can be checked once its key is revealed' };
  const seeds = checkSeeds(f);
  let computed = null, differences = [], error = null;
  try {
    computed = game.recompute(proof, { trace });
    differences = game.compare(proof.recorded || {}, computed);
    if (computed.error) error = computed.error;
  } catch (e) {
    error = `the round could not be played again: ${e.message}`;
  }
  const checks = {
    key_matches_hash: seeds.key_matches_hash,
    links_to_commitment: seeds.links_to_commitment,
    outcome_matches: !!computed && differences.length === 0,
    rules_followed: !!computed && !error,
  };
  const ok = checks.key_matches_hash && checks.links_to_commitment !== false && checks.outcome_matches && checks.rules_followed;
  return { ok, game: proof.game, checks, computed, differences, error };
}
