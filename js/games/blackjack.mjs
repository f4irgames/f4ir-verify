// Premium Blackjack: six decks, shuffled for every round; blackjack pays 3:2; the dealer stands on soft 17; insurance
// pays 2:1 on half the main bet; doubles on any two cards (also after a split); one split per hand (aces get one card
// each); a ten-card hand that has not busted wins (except against a dealer blackjack); with a ten up and a dealer
// blackjack, the doubled part of a doubled hand is returned. Side bets: Player Pair, 21+3, Dealer Pair.
//
// The round: the whole shoe (312 cards) is shuffled from the round's seeds before the deal; cards then leave it from
// the top in order. Deal: one card to each hand from the rightmost seat, then the dealer's up card; a second pass, then
// the dealer's second card. Decisions only decide which hand the next card goes to, never which card it is.
//
// input:    { bets: { seats: [{ seatIndex, mainBet, playerPair, twentyOnePlusThree }], dealerPair, dealerPairSeatIndex },
//             actions: [{ type: 'hit' | 'stand' | 'double' | 'split' | 'insurance' }] }   (cents, in the order played)
// recorded: { cards, dealer: { cards, total, busted, blackjack }, seats: [...], stake, win }
import { HmacRng, shuffle } from '../fair.mjs';

export const id = 'blackjack';
export const name = 'Premium Blackjack';
export const DECKS = 6;
const SUITS = ['C', 'H', 'S', 'D']; // clubs, hearts, spades, diamonds: the shoe's order before the shuffle
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const PAYS = {
  playerPair: { perfect: 25, colored: 12, mixed: 6 },
  dealerPair: { perfect: 25, colored: 12, mixed: 6 },
  twentyOnePlusThree: { 'suited-trips': 100, 'straight-flush': 40, trips: 30, straight: 10, flush: 5 },
};

export function makeShoe(decks = DECKS) {
  const out = [];
  for (let d = 0; d < decks; d++) for (const s of SUITS) for (const r of RANKS) out.push(r + s);
  return out;
}
export const shoeFromSeeds = (serverSeed, clientSeed, nonce, trace = null) => shuffle(makeShoe(), new HmacRng(serverSeed, clientSeed, nonce, trace));

const rankOf = (c) => c.slice(0, -1);
const suitOf = (c) => c.slice(-1);
const red = (c) => suitOf(c) === 'H' || suitOf(c) === 'D';
export const valueOf = (c) => { const r = rankOf(c); return r === 'A' ? 11 : 'JQK'.includes(r) ? 10 : Number(r); };
export function handValue(cards) {
  let total = 0, aces = 0;
  for (const c of cards) { const v = valueOf(c); total += v; if (v === 11) aces++; }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, soft: aces > 0 };
}
const isBlackjack = (cards) => cards.length === 2 && handValue(cards).total === 21;
function pairType(cards) {
  const [a, b] = cards;
  if (!a || !b || rankOf(a) !== rankOf(b)) return 'none';
  if (suitOf(a) === suitOf(b)) return 'perfect';
  return red(a) === red(b) ? 'colored' : 'mixed';
}
const straightValue = (r) => (r === 'A' ? 1 : RANKS.indexOf(r) + 2);
function threeStraight(ranks) {
  const v = ranks.map(straightValue).sort((x, y) => x - y);
  if (v[1] === v[0] + 1 && v[2] === v[1] + 1) return true;
  return v[0] === 1 && v[1] === 12 && v[2] === 13; // Q-K-A
}
function plus3Type(cards, up) {
  const three = [cards[0], cards[1], up];
  const sameRank = three.every((c) => rankOf(c) === rankOf(three[0]));
  const sameSuit = three.every((c) => suitOf(c) === suitOf(three[0]));
  if (sameRank && sameSuit) return 'suited-trips';
  const straight = threeStraight(three.map(rankOf));
  if (sameSuit && straight) return 'straight-flush';
  if (sameRank) return 'trips';
  if (straight) return 'straight';
  if (sameSuit) return 'flush';
  return 'none';
}
const side = (bet, type, kind) => (bet ? { bet, type, payout: type === 'none' ? 0 : bet * (PAYS[kind][type] + 1) } : null);

/**
 * Plays the round again from its seeds, bets and decisions.
 * @returns {{ cards: string[], stake: number, win: number, dealer: object, seats: object[], events: object[], error?: string }}
 */
// finish: 'stand' plays every hand still open when the decisions run out (the replay's "what if": change one
// decision and stand on the rest); a proof is always checked without it
export function recompute(proof, { trace = null, shoe: given = null, finish = null } = {}) {
  const f = proof.fair || {}, { bets, actions = [] } = proof.input;
  // given: a shoe laid out by hand (tests only); a proof always shuffles its shoe from the seeds
  const shoe = given || shoeFromSeeds(f.server_seed, f.client_seed, f.nonce, trace);
  let at = 0;
  const events = [];
  const draw = (to) => { const card = shoe[at]; events.push({ kind: 'card', card, index: at, ...to }); at++; return card; };
  const defs = bets.seats.slice().sort((a, b) => a.seatIndex - b.seatIndex);
  const hand = (seatIndex, handIndex, bet) => ({ seatIndex, handIndex, cards: [], bet, wager: bet, doubled: false, fromSplit: false, splitAces: false, done: false, busted: false, blackjack: false, charlie: false });
  const seats = defs.map((d) => ({ seatIndex: d.seatIndex, mainBet: d.mainBet, playerPair: d.playerPair || 0, plus3: d.twentyOnePlusThree || 0, hands: [hand(d.seatIndex, 0, d.mainBet)], initial: [] }));
  const bySeat = new Map(seats.map((s) => [s.seatIndex, s]));
  const order = seats.map((s) => s.seatIndex).sort((a, b) => b - a); // rightmost first
  const dealer = [];
  for (let pass = 0; pass < 2; pass++) {
    for (const si of order) bySeat.get(si).hands[0].cards.push(draw({ to: 'hand', seat: si, hand: 0 }));
    dealer.push(draw({ to: 'dealer', hole: pass === 1 }));
  }
  for (const s of seats) {
    s.initial = s.hands[0].cards.slice();
    if (isBlackjack(s.hands[0].cards)) { s.hands[0].blackjack = true; s.hands[0].done = true; }
  }
  const next = () => {
    for (const si of order) for (const h of bySeat.get(si).hands) if (!h.done) return { seatIndex: si, handIndex: h.handIndex };
    return null;
  };
  let active = next();
  const settleDraw = (h) => {
    const v = handValue(h.cards).total;
    if (v > 21) { h.busted = true; h.done = true; } else if (h.cards.length >= 10) { h.charlie = true; h.done = true; } else if (v === 21) h.done = true;
  };
  let stake = defs.reduce((a, d) => a + d.mainBet + (d.playerPair || 0) + (d.twentyOnePlusThree || 0), 0) + (bets.dealerPair || 0);
  const insurance = [];
  let error = null;
  for (const a of actions) {
    if (!active) { error = `a decision (${a.type}) after the last hand was done`; break; }
    const s = bySeat.get(active.seatIndex);
    const h = s.hands.find((x) => x.handIndex === active.handIndex);
    const canDouble = !h.done && h.cards.length === 2 && !h.doubled;
    const canSplit = !h.done && !h.fromSplit && s.hands.length < 2 && h.cards.length === 2 && valueOf(h.cards[0]) === valueOf(h.cards[1]);
    // options: the decisions open at this point (for the replay's "what if"; insurance stays as it was played)
    events.push({ kind: 'action', action: a.type, seat: s.seatIndex, hand: h.handIndex, options: ['hit', 'stand', ...(canDouble ? ['double'] : []), ...(canSplit ? ['split'] : [])] });
    if (a.type === 'insurance') { const amount = Math.floor(s.mainBet / 2); insurance.push({ seat: s.seatIndex, amount }); stake += amount; continue; }
    if (a.type === 'hit') { h.cards.push(draw({ to: 'hand', seat: s.seatIndex, hand: h.handIndex })); settleDraw(h); }
    else if (a.type === 'stand') h.done = true;
    else if (a.type === 'double') {
      if (!canDouble) { error = 'double was not possible there'; break; }
      stake += h.bet; h.wager += h.bet; h.doubled = true;
      h.cards.push(draw({ to: 'hand', seat: s.seatIndex, hand: h.handIndex })); settleDraw(h); h.done = true;
    } else if (a.type === 'split') {
      if (!canSplit) { error = 'split was not possible there'; break; }
      stake += h.bet;
      const [c1, c2] = h.cards;
      const h2 = hand(s.seatIndex, s.hands.length, h.bet);
      h2.cards = [c2]; h2.fromSplit = true; h.cards = [c1]; h.fromSplit = true;
      s.hands.push(h2);
      const aces = valueOf(c1) === 11;
      if (aces) { h.splitAces = h2.splitAces = true; h.done = h2.done = true; }
      h.cards.push(draw({ to: 'hand', seat: s.seatIndex, hand: h.handIndex }));
      h2.cards.push(draw({ to: 'hand', seat: s.seatIndex, hand: h2.handIndex }));
      if (!aces) { settleDraw(h); settleDraw(h2); }
    } else { error = `unknown decision ${a.type}`; break; }
    if (h.done) active = next();
    // after a split the split-off hand (hand 1) is played first, then hand 0
    if (a.type === 'split' && !h.done && !s.hands[1].done) active = { seatIndex: s.seatIndex, handIndex: 1 };
  }
  if (!error && active && finish === 'stand') {
    while (active) {
      events.push({ kind: 'action', action: 'stand', seat: active.seatIndex, hand: active.handIndex, finished: true });
      bySeat.get(active.seatIndex).hands.find((x) => x.handIndex === active.handIndex).done = true;
      active = next();
    }
  }
  if (!error && active) error = 'the round ended with a hand still to play';
  // the dealer: the second card is turned, then draws to 17 (stands on soft 17), unless every hand busted
  events.push({ kind: 'reveal', card: dealer[1] });
  if (!seats.every((s) => s.hands.every((h) => h.busted))) {
    while (handValue(dealer).total < 17) dealer.push(draw({ to: 'dealer' }));
  }
  const dv = handValue(dealer);
  const dealerBJ = dealer.length === 2 && dv.total === 21;
  const up = dealer[0];
  let win = 0;
  const seatOut = seats.map((s) => {
    const hands = s.hands.map((h) => {
      const v = handValue(h.cards).total;
      let outcome = 'lose', payout = 0;
      if (h.busted) outcome = 'bust';
      else if (h.blackjack) { if (dealerBJ) { outcome = 'push'; payout = h.wager; } else { outcome = 'blackjack'; payout = h.wager + Math.floor((h.wager * 3) / 2); } }
      else if (dealerBJ) { if (h.doubled && valueOf(up) === 10) payout = h.bet; }
      else if (h.charlie || dv.total > 21 || v > dv.total) { outcome = 'win'; payout = h.wager * 2; }
      else if (v === dv.total) { outcome = 'push'; payout = h.wager; }
      win += payout;
      return { cards: h.cards.slice(), total: v, outcome, bet: h.bet, wager: h.wager, payout, doubled: h.doubled, split: h.fromSplit, blackjack: h.blackjack, busted: h.busted, charlie: h.charlie };
    });
    const pp = side(s.playerPair, pairType(s.initial), 'playerPair');
    const p3 = side(s.plus3, plus3Type(s.initial, up), 'twentyOnePlusThree');
    win += (pp ? pp.payout : 0) + (p3 ? p3.payout : 0);
    return { seat: s.seatIndex, hands, playerPair: pp, twentyOnePlusThree: p3 };
  });
  const dp = side(bets.dealerPair || 0, pairType(dealer), 'dealerPair');
  if (dp) win += dp.payout;
  win += insurance.reduce((a, x) => a + (dealerBJ ? x.amount * 3 : 0), 0);
  events.push({ kind: 'settle' });
  return {
    cards: shoe.slice(0, at), shoe, used: at, stake, win, insurance,
    dealer: { cards: dealer.slice(), total: dv.total, busted: dv.total > 21, blackjack: dealerBJ },
    seats: seatOut, dealerPair: dp, events, ...(error ? { error } : {}),
  };
}

/** What the recorded round says, laid next to what the seeds give: a list of differences (empty = the same). */
export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  same('cards dealt, in order', recorded.cards, c.cards);
  same('dealer cards', recorded.dealer && recorded.dealer.cards, c.dealer.cards);
  same('stake', recorded.stake, c.stake);
  same('win', recorded.win, c.win);
  for (const s of recorded.seats || []) {
    const cs = c.seats.find((x) => x.seat === s.seat);
    (s.hands || []).forEach((h, i) => {
      const ch = cs && cs.hands[i];
      same(`seat ${s.seat + 1}, hand ${i + 1}: outcome`, h.outcome, ch && ch.outcome);
      same(`seat ${s.seat + 1}, hand ${i + 1}: paid`, h.payout, ch && ch.payout);
    });
  }
  return diffs;
}
