// Prime European Roulette: one zero, numbers 0 to 36. A spin is one number: int(37) from the round's seeds (every
// pocket 1 in 37). The bets take no part in the draw. A bet returns its stake x (pays + 1) when its spot covers the
// number; even money, dozens and columns lose on 0.
//
// input:    { bets: { <spot id>: cents } }           (spot ids of the table: roulette-bets.mjs)
// recorded: { number, stake, win }
import { HmacRng } from '../fair.mjs';
import { SPOTS } from './roulette-bets.mjs';

export const id = 'roulette';
export const name = 'Prime European Roulette';
export const POCKETS = 37;
export const spot = (sid) => { const s = SPOTS[String(sid)]; return s ? { id: String(sid), type: s[0], numbers: s[1], pays: s[2], label: s[3] } : null; };
export const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export function recompute(proof, { trace = null } = {}) {
  const f = proof.fair;
  const number = new HmacRng(f.server_seed, f.client_seed, f.nonce, trace).int(POCKETS);
  let stake = 0, win = 0, error = null;
  const bets = [];
  for (const [sid, amount] of Object.entries(proof.input.bets || {})) {
    const s = spot(sid);
    if (!s) { error = `unknown bet spot ${sid}`; continue; }
    const won = s.numbers.includes(number);
    const ret = won ? amount * (s.pays + 1) : 0;
    stake += amount; win += ret;
    bets.push({ ...s, amount, won, ret });
  }
  return { number, colour: number === 0 ? 'green' : RED.has(number) ? 'red' : 'black', stake, win, bets, events: [{ kind: 'spin', number }], ...(error ? { error } : {}) };
}

export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  same('number', recorded.number, c.number);
  same('stake', recorded.stake, c.stake);
  same('win', recorded.win, c.win);
  return diffs;
}
