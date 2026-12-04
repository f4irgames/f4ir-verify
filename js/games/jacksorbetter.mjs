// Jacks or Better (multi-hand, 8/5 paytable). Cards are numbers 0..51: suit * 13 + rank (suits c h s d, ranks 2..A).
//
// Hand (one nonce): a 52-card deck in order 0..51 is shuffled from the round's seeds; its top 5 cards are the deal
// every hand shows. Hand 1 draws from the rest of that deck, in order. Each further hand has its own deck: the 47
// cards not dealt, in order, shuffled again from the same random numbers, hand after hand. Holding only decides how
// many cards each hand takes from the top of its deck (one per discard, left to right).
// Win of a hand: paytable x coins x coin value (royal flush with 5 coins: 4,000 coins).
//
// High Card Gamble (one nonce per step): a fresh deck shuffled from the step's seeds; the dealer's card is its top
// card, the four face-down cards the next four, left to right; the player turns one: higher rank wins 2x the stake,
// the same rank returns it (aces high).
//
// input (hand):     { hands, coin, coins, holds: [0|1 x5] }
// recorded (hand):  { dealt, finals, ranks, stake, win }
// input (gamble):   { half, slot (2..5), bank_before }
// recorded (gamble):{ dealer, hidden, card, result, stake, win }
import { HmacRng, shuffle } from '../fair.mjs';

export const id = 'jacksorbetter';
export const name = 'Jacks or Better';
const SUITS = ['c', 'h', 's', 'd'], RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
export const cardName = (c) => RANKS[c % 13] + SUITS[Math.floor(c / 13)];
const deck = () => Array.from({ length: 52 }, (_, i) => i);
export const PAY_PER_COIN = { ROYAL_FLUSH: 250, STRAIGHT_FLUSH: 50, FOUR_OF_A_KIND: 25, FULL_HOUSE: 8, FLUSH: 5, STRAIGHT: 4, THREE_OF_A_KIND: 3, TWO_PAIR: 2, JACKS_OR_BETTER: 1, NOTHING: 0 };

export function evaluate(cards) {
  const counts = new Array(13).fill(0);
  let flush = true;
  const s0 = Math.floor(cards[0] / 13);
  for (const c of cards) { counts[c % 13]++; if (Math.floor(c / 13) !== s0) flush = false; }
  const groups = counts.filter((n) => n > 0).sort((a, b) => b - a);
  let straight = false, high = -1;
  if (groups.length === 5) {
    const ranks = [];
    for (let r = 0; r < 13; r++) if (counts[r]) ranks.push(r);
    if (ranks[4] - ranks[0] === 4) { straight = true; high = ranks[4]; } else if (ranks[4] === 12 && ranks[3] === 3) { straight = true; high = 3; }
  }
  if (straight && flush) return high === 12 ? 'ROYAL_FLUSH' : 'STRAIGHT_FLUSH';
  if (groups[0] === 4) return 'FOUR_OF_A_KIND';
  if (groups[0] === 3 && groups[1] === 2) return 'FULL_HOUSE';
  if (flush) return 'FLUSH';
  if (straight) return 'STRAIGHT';
  if (groups[0] === 3) return 'THREE_OF_A_KIND';
  if (groups[0] === 2 && groups[1] === 2) return 'TWO_PAIR';
  if (groups[0] === 2) for (let r = 9; r <= 12; r++) if (counts[r] === 2) return 'JACKS_OR_BETTER';
  return 'NOTHING';
}
const payCoins = (hand, coins) => (hand === 'ROYAL_FLUSH' && coins === 5 ? 4000 : PAY_PER_COIN[hand] * coins);

function recomputeHand(proof, trace) {
  const f = proof.fair, { hands, coin, coins, holds } = proof.input;
  const rng = new HmacRng(f.server_seed, f.client_seed, f.nonce, trace);
  const d = shuffle(deck(), rng);
  const dealt = d.slice(0, 5);
  const rest = deck().filter((c) => !dealt.includes(c));
  const draws = [d.slice(5, 10)];
  for (let h = 1; h < hands; h++) draws.push(shuffle(rest, rng).slice(0, 5));
  const finals = draws.map((dk) => { let n = 0; return dealt.map((c, i) => (holds[i] ? c : dk[n++])); });
  const ranks = finals.map(evaluate);
  const wins = ranks.map((r) => payCoins(r, coins) * coin);
  const events = [...dealt.map((c, i) => ({ kind: 'card', card: cardName(c), index: i, to: 'deal' })), { kind: 'hold', holds }, { kind: 'draw' }, { kind: 'settle' }];
  return {
    kind: 'hand', deck: d.map(cardName), dealt: dealt.map(cardName), finals: finals.map((h) => h.map(cardName)), ranks, wins,
    draws: draws.map((dk) => dk.map(cardName)), stake: coin * coins * hands, win: wins.reduce((a, b) => a + b, 0), events,
  };
}

function recomputeGamble(proof, trace) {
  const f = proof.fair, { half, slot, bank_before: bank } = proof.input;
  const d = shuffle(deck(), new HmacRng(f.server_seed, f.client_seed, f.nonce, trace));
  const dealer = d[0], hidden = d.slice(1, 5);
  const card = hidden[slot - 2];
  const stake = half ? Math.floor(bank / 2) : bank;
  const p = card % 13, q = dealer % 13;
  const result = p > q ? 'win' : p < q ? 'lose' : 'tie';
  const win = result === 'win' ? stake * 2 : result === 'tie' ? stake : 0;
  const error = slot >= 2 && slot <= 5 ? null : 'slot must be 2 to 5';
  return {
    kind: 'gamble', deck: d.map(cardName), dealer: cardName(dealer), hidden: hidden.map(cardName), card: card == null ? null : cardName(card), result, stake, win,
    events: [{ kind: 'card', card: cardName(dealer), index: 0, to: 'dealer' }, { kind: 'pick', slot }, { kind: 'settle' }], ...(error ? { error } : {}),
  };
}

export function recompute(proof, { trace = null } = {}) {
  return proof.kind === 'gamble' ? recomputeGamble(proof, trace) : recomputeHand(proof, trace);
}

export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  if (c.kind === 'gamble') {
    same("dealer's card", recorded.dealer, c.dealer);
    same('face-down cards', recorded.hidden, c.hidden);
    same('card turned', recorded.card, c.card);
    same('result', recorded.result, c.result);
  } else {
    same('deal', recorded.dealt, c.dealt);
    same('final hands', recorded.finals, c.finals);
    same('hands made', recorded.ranks, c.ranks);
  }
  same('stake', recorded.stake, c.stake);
  same('win', recorded.win, c.win);
  return diffs;
}
