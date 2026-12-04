// F4IR Texas Hold'em (Heads Up Hold'em): player against dealer, one 52-card deck shuffled for every hand from the
// round's seeds. The whole order is fixed before the first card: player d[0] d[2], dealer d[1] d[3], board d[4..8]
// (flop 4-6, turn 7, river 8). Equal ANTE and ODDS; optional TRIPS PLUS and POCKET BONUS; one raise per hand: 3x the
// ante on the pocket cards, 2x on the flop, 1x on the river; after two checks the player raises 1x or folds.
// The dealer needs a pair to qualify; without it the ANTE pushes. ODDS pays by the player's hand when the player
// wins (straight or better, else it pushes) and has a bad-beat table when the dealer beats a straight or better.
// The game counts money in currency units rounded to the cent; proofs carry cents.
//
// input:    { bets: { ante, trips, pocket }, actions: ['check' | 'raise' | 'fold', ...] }      (cents)
// recorded: { cards: { player, dealer, board }, winner, raiseAt, folded, outcomes, stake, win }   (cents)
import { HmacRng, shuffle } from '../fair.mjs';

export const id = 'texasholdem';
export const name = "F4IR Texas Hold'em";
const RANKS = '23456789TJQKA', SUITS = 'cdhs';
export const HANDS = ['high card', 'pair', 'two pair', 'trips', 'straight', 'flush', 'full house', 'quads', 'straight flush', 'royal flush'];
const [, PAIR, , TRIPS, STRAIGHT, FLUSH, FULL_HOUSE, QUADS, STRAIGHT_FLUSH, ROYAL] = HANDS.map((_, i) => i);
export const cardName = (c) => RANKS[c >> 2] + SUITS[c & 3];
export const RAISE = { preflop: 3, flop: 2, river: 1 };
const ODDS_WIN = { [ROYAL]: 500, [STRAIGHT_FLUSH]: 50, [QUADS]: 10, [FULL_HOUSE]: 3, [FLUSH]: 1.5, [STRAIGHT]: 1 };
const BAD_BEAT = { [STRAIGHT_FLUSH]: 500, [QUADS]: 50, [FULL_HOUSE]: 10, [FLUSH]: 8, [STRAIGHT]: 5 };
const TRIPS_PLUS = { [ROYAL]: 100, [STRAIGHT_FLUSH]: 40, [QUADS]: 30, [FULL_HOUSE]: 8, [FLUSH]: 6, [STRAIGHT]: 5, [TRIPS]: 3 };
const POCKET_BONUS = { aces: 30, aceFaceSuited: 20, aceFace: 10, pair: 5 };
const r2 = (x) => Math.round(x * 100) / 100;
const cents = (x) => Math.round(x * 100);

const pack = (cat, ks) => { let v = cat; for (let i = 0; i < 5; i++) v = v * 16 + (ks[i] ?? 0); return v; };
export const category = (v) => Math.floor(v / 1048576);
function straightHigh(mask) {
  for (let hi = 12; hi >= 4; hi--) { const m = 0x1f << (hi - 4); if ((mask & m) === m) return hi; }
  return (mask & 0x100f) === 0x100f ? 3 : -1;
}
/** The value of the best five-card hand out of 5 to 7 cards (higher is better). */
export function best(cards) {
  const counts = new Array(13).fill(0), suitMask = [0, 0, 0, 0], suitCount = [0, 0, 0, 0];
  let mask = 0;
  for (const c of cards) { const r = c >> 2, s = c & 3; counts[r]++; suitMask[s] |= 1 << r; suitCount[s]++; mask |= 1 << r; }
  let flushSuit = -1;
  for (let s = 0; s < 4; s++) if (suitCount[s] >= 5) flushSuit = s;
  if (flushSuit >= 0) { const sh = straightHigh(suitMask[flushSuit]); if (sh === 12) return pack(ROYAL, [12]); if (sh >= 0) return pack(STRAIGHT_FLUSH, [sh]); }
  const quads = [], trips = [], pairs = [], singles = [];
  for (let r = 12; r >= 0; r--) { const n = counts[r]; if (n === 4) quads.push(r); else if (n === 3) trips.push(r); else if (n === 2) pairs.push(r); else if (n === 1) singles.push(r); }
  if (quads.length) return pack(QUADS, [quads[0], Math.max(...[...trips, ...pairs, ...singles, ...quads.slice(1)], -1)]);
  if (trips.length && (trips.length > 1 || pairs.length)) return pack(FULL_HOUSE, [trips[0], Math.max(trips[1] ?? -1, pairs[0] ?? -1)]);
  if (flushSuit >= 0) { const ks = []; for (let r = 12; r >= 0 && ks.length < 5; r--) if (suitMask[flushSuit] & (1 << r)) ks.push(r); return pack(FLUSH, ks); }
  const sh = straightHigh(mask);
  if (sh >= 0) return pack(STRAIGHT, [sh]);
  if (trips.length) return pack(TRIPS, [trips[0], ...[...pairs, ...singles].sort((a, b) => b - a).slice(0, 2)]);
  if (pairs.length >= 2) return pack(2, [pairs[0], pairs[1], [...pairs.slice(2), ...singles].sort((a, b) => b - a)[0]]);
  if (pairs.length === 1) return pack(PAIR, [pairs[0], ...singles.slice(0, 3)]);
  return pack(0, singles.slice(0, 5));
}
function pocketKind([a, b]) {
  const ra = a >> 2, rb = b >> 2, suited = (a & 3) === (b & 3);
  if (ra === rb) return ra === 12 ? 'aces' : 'pair';
  const hi = Math.max(ra, rb), lo = Math.min(ra, rb);
  return hi === 12 && lo >= 9 ? (suited ? 'aceFaceSuited' : 'aceFace') : null;
}

export function recompute(proof, { trace = null } = {}) {
  const f = proof.fair, inp = proof.input;
  const d = shuffle(Array.from({ length: 52 }, (_, i) => i), new HmacRng(f.server_seed, f.client_seed, f.nonce, trace));
  const player = [d[0], d[2]], dealer = [d[1], d[3]], board = d.slice(4, 9);
  const events = [
    { kind: 'card', card: cardName(d[0]), index: 0, to: 'player' }, { kind: 'card', card: cardName(d[1]), index: 1, to: 'dealer', down: true },
    { kind: 'card', card: cardName(d[2]), index: 2, to: 'player' }, { kind: 'card', card: cardName(d[3]), index: 3, to: 'dealer', down: true },
  ];
  // the game's own money: currency units, rounded to the cent
  const ante = r2(inp.bets.ante / 100), trips = r2((inp.bets.trips || 0) / 100), pocket = r2((inp.bets.pocket || 0) / 100);
  const b = { ante, odds: ante, trips, pocket, raise: 0 };
  let stage = 'preflop', raiseAt = null, folded = false, error = null;
  for (const a of inp.actions || []) {
    const allowed = stage === 'preflop' || stage === 'flop' ? ['check', 'raise'] : stage === 'river' ? ['fold', 'raise'] : [];
    if (!allowed.includes(a)) { error = `${a} is not possible on the ${stage}`; break; }
    events.push({ kind: 'action', action: a, stage });
    if (a === 'raise') { b.raise = r2(RAISE[stage] * ante); raiseAt = stage; stage = 'done'; }
    else if (a === 'fold') { folded = true; stage = 'done'; }
    else {
      if (stage === 'preflop') board.slice(0, 3).forEach((c, i) => events.push({ kind: 'card', card: cardName(c), index: 4 + i, to: 'board' }));
      else board.slice(3).forEach((c, i) => events.push({ kind: 'card', card: cardName(c), index: 7 + i, to: 'board' }));
      stage = stage === 'preflop' ? 'flop' : 'river';
    }
  }
  if (!error && stage !== 'done') error = 'the hand did not end';
  // the board still face down is dealt, then the dealer's cards are turned
  const shown = events.filter((e) => e.to === 'board').length;
  board.slice(shown).forEach((c, i) => events.push({ kind: 'card', card: cardName(c), index: 4 + shown + i, to: 'board' }));
  events.push({ kind: 'reveal', cards: dealer.map(cardName) });
  const pv = best([...player, ...board]), dv = best([...dealer, ...board]);
  const pc = category(pv), dc = category(dv);
  const line = (stake, mult, outcome) => ({ stake, pay: r2(stake * (1 + mult)), outcome });
  const lose = (stake) => ({ stake, pay: 0, outcome: stake ? 'lose' : 'none' });
  const push = (stake) => ({ stake, pay: stake, outcome: 'push' });
  const qualifies = dc >= PAIR;
  const res = {};
  let winner;
  if (folded) { winner = 'fold'; res.ante = lose(b.ante); res.odds = lose(b.odds); res.raise = lose(0); }
  else {
    winner = pv > dv ? 'player' : pv < dv ? 'dealer' : 'tie';
    if (winner === 'tie') { res.ante = push(b.ante); res.odds = push(b.odds); res.raise = push(b.raise); }
    else if (winner === 'player') {
      res.ante = qualifies ? line(b.ante, 1, 'win') : push(b.ante);
      res.raise = line(b.raise, 1, 'win');
      res.odds = ODDS_WIN[pc] != null ? line(b.odds, ODDS_WIN[pc], 'win') : push(b.odds);
    } else {
      res.ante = qualifies ? lose(b.ante) : push(b.ante);
      res.raise = lose(b.raise);
      res.odds = BAD_BEAT[pc] != null ? line(b.odds, BAD_BEAT[pc], 'badBeat') : lose(b.odds);
    }
  }
  res.trips = b.trips ? (TRIPS_PLUS[pc] != null ? line(b.trips, TRIPS_PLUS[pc], 'win') : lose(b.trips)) : { stake: 0, pay: 0, outcome: 'none' };
  const pk = pocketKind(player);
  res.pocket = b.pocket ? (pk ? line(b.pocket, POCKET_BONUS[pk], 'win') : lose(b.pocket)) : { stake: 0, pay: 0, outcome: 'none' };
  const stake = r2(b.ante + b.odds + b.raise + b.trips + b.pocket);
  const pay = r2(Object.values(res).reduce((s, x) => s + x.pay, 0));
  events.push({ kind: 'settle' });
  return {
    cards: { player: player.map(cardName), dealer: dealer.map(cardName), board: board.map(cardName) },
    deck: d.map(cardName), used: 9, winner, qualifies, raiseAt, folded, pocketKind: pk,
    playerHand: HANDS[pc], dealerHand: HANDS[dc],
    outcomes: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v.outcome])),
    bets: Object.fromEntries(Object.entries(res).map(([k, v]) => [k, { stake: cents(v.stake), returned: cents(v.pay), outcome: v.outcome }])),
    stake: cents(stake), win: cents(pay), events, ...(error ? { error } : {}),
  };
}

export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  same('player cards', recorded.cards && recorded.cards.player, c.cards.player);
  same('dealer cards', recorded.cards && recorded.cards.dealer, c.cards.dealer);
  same('board', recorded.cards && recorded.cards.board, c.cards.board);
  same('winner', recorded.winner, c.winner);
  same('results per bet', recorded.outcomes, c.outcomes);
  same('stake', recorded.stake, c.stake);
  same('win', recorded.win, c.win);
  return diffs;
}
