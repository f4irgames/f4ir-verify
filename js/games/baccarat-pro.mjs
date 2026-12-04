// F4IR Baccarat Pro (punto banco): eight decks, shuffled for every hand from the round's seeds; dealt from the top:
// Player, Banker, Player, Banker, then the third cards by the standard tableau. Nine bet areas; a return is the stake
// x the area's gross return, rounded down to the cent: Player 2, Banker 1.95, Tie 9, Player / Banker pair 12, Either
// pair 6, Perfect pair 26, Big 1.54 (five or six cards), Small 2.5 (four). Player and Banker come back on a tie.
//
// input:    { bets: { bPlayer, bBanker, bTie, bPlayerPair, bBankerPair, bEitherPair, bPerfectPair, bBig, bSmall: cents } }
// recorded: { cards, playerCards, bankerCards, playerPoints, bankerPoints, wins, stake, win }
import { HmacRng, shuffle } from '../fair.mjs';

export const id = 'baccarat-pro';
export const name = 'F4IR Baccarat Pro';
const SUITS = ['s', 'h', 'c', 'd'];
const RANKS = ['a', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'j', 'q', 'k'];
const VALUE = { a: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, 10: 0, j: 0, q: 0, k: 0 };
export const AREAS = ['bPlayer', 'bBanker', 'bTie', 'bPlayerPair', 'bBankerPair', 'bEitherPair', 'bPerfectPair', 'bBig', 'bSmall'];
export const PAYOUT = { bPlayer: 2, bBanker: 1.95, bTie: 9, bPlayerPair: 12, bBankerPair: 12, bEitherPair: 6, bPerfectPair: 26, bBig: 1.54, bSmall: 2.5 };
const value = (c) => VALUE[c.slice(2)];
const rank = (c) => c.slice(2);
export function makeShoe() { const out = []; for (let d = 0; d < 8; d++) for (const s of SUITS) for (const r of RANKS) out.push(s + ':' + r); return out; }
const points = (cards) => cards.reduce((t, c) => t + value(c), 0) % 10;
function bankerDraws(b, p3) {
  if (p3 == null) return b <= 5;
  if (b <= 2) return true;
  if (b === 3) return p3 !== 8;
  if (b === 4) return p3 >= 2 && p3 <= 7;
  if (b === 5) return p3 >= 4 && p3 <= 7;
  if (b === 6) return p3 === 6 || p3 === 7;
  return false;
}

export function recompute(proof, { trace = null } = {}) {
  const f = proof.fair;
  const shoe = shuffle(makeShoe(), new HmacRng(f.server_seed, f.client_seed, f.nonce, trace));
  let i = 0;
  const events = [];
  const next = (to) => { const card = shoe[i]; events.push({ kind: 'card', card, index: i, to }); i++; return card; };
  const player = [next('player')], banker = [next('banker')];
  player.push(next('player')); banker.push(next('banker'));
  let p = points(player), b = points(banker);
  if (p < 8 && b < 8) {
    let p3 = null;
    if (p <= 5) { const c = next('player'); player.push(c); p3 = value(c); p = points(player); }
    if (bankerDraws(b, p3)) { banker.push(next('banker')); b = points(banker); }
  }
  const tie = p === b, pp = rank(player[0]) === rank(player[1]), bp = rank(banker[0]) === rank(banker[1]);
  const won = {
    bPlayer: p > b, bBanker: b > p, bTie: tie, bPlayerPair: pp, bBankerPair: bp, bEitherPair: pp || bp,
    bPerfectPair: player[0] === player[1] || banker[0] === banker[1], bBig: player.length + banker.length > 4, bSmall: player.length + banker.length === 4,
  };
  const bets = proof.input.bets || {};
  const wins = {};
  let back = 0, win = 0, stake = 0, error = null;
  for (const k of Object.keys(bets)) if (!AREAS.includes(k)) error = `unknown bet ${k}`;
  for (const a of AREAS) {
    const s = bets[a] || 0;
    let w = 0;
    if (won[a]) w = Math.floor(s * PAYOUT[a] + 1e-9);
    else if (tie && (a === 'bPlayer' || a === 'bBanker')) { w = s; back += s; }
    wins[a] = w; win += w; stake += s;
  }
  events.push({ kind: 'settle' });
  return { cards: shoe.slice(0, i), shoe, used: i, player, banker, playerPoints: p, bankerPoints: b, wins, back, stake, win, events, ...(error ? { error } : {}) };
}

export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  same('cards dealt, in order', recorded.cards, c.cards);
  same('player points', recorded.playerPoints, c.playerPoints);
  same('banker points', recorded.bankerPoints, c.bankerPoints);
  same('returns per bet', recorded.wins, c.wins);
  same('stake', recorded.stake, c.stake);
  same('win', recorded.win, c.win);
  return diffs;
}
