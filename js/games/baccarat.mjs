// F4IR Baccarat (punto banco): eight decks, shuffled for every hand from the round's seeds; the hand is dealt from the
// top: Player, Banker, Player, Banker, then the third cards by the standard tableau. The bets cannot change the cards.
// Returns are whole cents, rounded down: Player 1:1, Banker 0.95:1, Tie 8:1, pairs 11:1, Small 1.5:1 (four cards),
// Big 0.54:1 (five or six), Lucky 6 12:1 (two-card banker 6 win) or 20:1 (three-card). Player and Banker push on a tie.
//
// input:    { bets: { PLAYER, BANKER, TIE, PLAYER_PAIR, BANKER_PAIR, SMALL, BIG, LUCKY_SIX: cents } }
// recorded: { cards, playerCards, bankerCards, playerTotal, bankerTotal, winner, wins, stake, win }
import { HmacRng, shuffle } from '../fair.mjs';

export const id = 'baccarat';
export const name = 'F4IR Baccarat';
export const DECKS = 8;
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
const SUITS = ['s', 'h', 'd', 'c'];
const VALUE = { A: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9, T: 0, J: 0, Q: 0, K: 0 };
export const value = (c) => VALUE[c[0]];
export function makeShoe() { const out = []; for (let d = 0; d < DECKS; d++) for (const s of SUITS) for (const r of RANKS) out.push(r + s); return out; }
const total = (cards) => cards.reduce((t, c) => t + value(c), 0) % 10;
function bankerDraws(t, third) {
  if (t <= 2) return true;
  if (third == null) return t <= 5;
  const v = value(third);
  switch (t) { case 3: return v !== 8; case 4: return v >= 2 && v <= 7; case 5: return v >= 4 && v <= 7; case 6: return v === 6 || v === 7; default: return false; }
}
export const PAYS = { PLAYER: [2, 1], BANKER: [39, 20], TIE: [9, 1], PLAYER_PAIR: [12, 1], BANKER_PAIR: [12, 1], SMALL: [5, 2], BIG: [77, 50], LUCKY_SIX_2: [13, 1], LUCKY_SIX_3: [21, 1] };
const pay = (s, [n, d]) => Math.floor((s * n) / d);

export function recompute(proof, { trace = null } = {}) {
  const f = proof.fair;
  const shoe = shuffle(makeShoe(), new HmacRng(f.server_seed, f.client_seed, f.nonce, trace));
  let i = 0;
  const events = [];
  const next = (to) => { const card = shoe[i]; events.push({ kind: 'card', card, index: i, to }); i++; return card; };
  const player = [], banker = [];
  player.push(next('player')); banker.push(next('banker')); player.push(next('player')); banker.push(next('banker'));
  let pt = total(player), bt = total(banker);
  const natural = pt >= 8 || bt >= 8;
  let third = null;
  if (!natural) {
    if (pt <= 5) { third = next('player'); player.push(third); pt = total(player); }
    if (bankerDraws(bt, third)) { banker.push(next('banker')); bt = total(banker); }
  }
  const winner = pt > bt ? 'PLAYER' : bt > pt ? 'BANKER' : 'TIE';
  const pp = player[0][0] === player[1][0], bp = banker[0][0] === banker[1][0];
  const n = player.length + banker.length;
  const wins = {};
  let stake = 0, win = 0, error = null;
  for (const [type, s] of Object.entries(proof.input.bets || {})) {
    let r = 0;
    switch (type) {
      case 'PLAYER': r = winner === 'TIE' ? s : winner === 'PLAYER' ? pay(s, PAYS.PLAYER) : 0; break;
      case 'BANKER': r = winner === 'TIE' ? s : winner === 'BANKER' ? pay(s, PAYS.BANKER) : 0; break;
      case 'TIE': r = winner === 'TIE' ? pay(s, PAYS.TIE) : 0; break;
      case 'PLAYER_PAIR': r = pp ? pay(s, PAYS.PLAYER_PAIR) : 0; break;
      case 'BANKER_PAIR': r = bp ? pay(s, PAYS.BANKER_PAIR) : 0; break;
      case 'SMALL': r = n === 4 ? pay(s, PAYS.SMALL) : 0; break;
      case 'BIG': r = n >= 5 ? pay(s, PAYS.BIG) : 0; break;
      case 'LUCKY_SIX': r = winner === 'BANKER' && bt === 6 ? pay(s, banker.length === 2 ? PAYS.LUCKY_SIX_2 : PAYS.LUCKY_SIX_3) : 0; break;
      default: error = `unknown bet ${type}`;
    }
    wins[type] = r; stake += s; win += r;
  }
  events.push({ kind: 'settle' });
  return { cards: shoe.slice(0, i), shoe, used: i, player, banker, playerTotal: pt, bankerTotal: bt, winner, natural, playerPair: pp, bankerPair: bp, wins, stake, win, events, ...(error ? { error } : {}) };
}

export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  same('cards dealt, in order', recorded.cards, c.cards);
  same('winner', recorded.winner, c.winner);
  same('player total', recorded.playerTotal, c.playerTotal);
  same('banker total', recorded.bankerTotal, c.bankerTotal);
  same('returns per bet', recorded.wins, c.wins);
  same('stake', recorded.stake, c.stake);
  same('win', recorded.win, c.win);
  return diffs;
}
