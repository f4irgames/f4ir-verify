// F4IR Craps: two dice per roll, from the roll's own seeds: die 1 = int(6) + 1, then die 2 = int(6) + 1. The bets on
// the table cannot change the dice. Chips stay on the table from roll to roll; each roll is settled by the rules
// below (the game's own engine/craps.mjs): line bets, odds (up to 3x the line bet), come and don't come, place, place
// lose, buy and lay (5% commission on a win), hardways, big 6 / 8, field and the one-roll bets. Whole cents, rounded
// down. A proof also checks that the table the player rolled is allowed by the rules from the table left by the roll
// before (pass line locked once a point is on, odds only behind a working bet, come points move only from the bars);
// the table limits are the operator's and not part of fairness, so they are not checked here.
//
// input:    { point, carried: [68 cents] | null, bets: [68 cents] }     (point 0 = come-out roll)
// recorded: { dice, total, pointAfter, after, decisions, payout, refunds, stake, win }
import { HmacRng } from '../fair.mjs';

export const id = 'craps';
export const name = 'F4IR Craps';
export const BET_ID = {
  PASS: 0,
  DONT_PASS: 1,
  BIG8: 2,
  BIG6: 3,
  FIELD: 4,
  COME: 5,
  DONT_COME: 6,
  COME_POINT: { 4: 7, 5: 8, 6: 9, 8: 10, 9: 11, 10: 12 },
  PLACE_WIN: { 4: 13, 5: 16, 6: 19, 8: 22, 9: 25, 10: 28 },
  PLACE_LOSE: { 4: 14, 5: 17, 6: 20, 8: 23, 9: 26, 10: 29 },
  DONT_COME_POINT: { 4: 15, 5: 18, 6: 21, 8: 24, 9: 27, 10: 30 },
  ANY_CRAPS: 31,
  ANY_7: 32,
  HARD6: 33,
  HARD10: 34,
  HARD8: 35,
  HARD4: 36,
  ANY_3: 37,
  ANY_2: 38,
  ANY_12: 39,
  ANY_11: 40,
  DONT_PASS_ODDS: 41,
  PASS_ODDS: 42,
  BUY: { 4: 43, 5: 44, 6: 45, 8: 46, 9: 47, 10: 48 },
  LAY: { 4: 49, 5: 50, 6: 51, 8: 52, 9: 53, 10: 54 },
  COME_ODDS: { 4: 55, 5: 56, 6: 57, 8: 58, 9: 59, 10: 60 },
  DONT_COME_ODDS: { 4: 61, 5: 62, 6: 63, 8: 64, 9: 65, 10: 66 },
  HORN: 67,
};
export const SLOTS = 68;
export const NUMBERS = [4, 5, 6, 8, 9, 10];

// net win per unit staked, as [numerator, denominator]
export const ODDS_PASS = { 4: [2, 1], 5: [3, 2], 6: [6, 5], 8: [6, 5], 9: [3, 2], 10: [2, 1] };
export const ODDS_DONT = { 4: [1, 2], 5: [2, 3], 6: [5, 6], 8: [5, 6], 9: [2, 3], 10: [1, 2] };
export const PLACE_WIN_ODDS = { 4: [9, 5], 5: [7, 5], 6: [7, 6], 8: [7, 6], 9: [7, 5], 10: [9, 5] };
export const PLACE_LOSE_ODDS = { 4: [5, 11], 5: [5, 8], 6: [4, 5], 8: [4, 5], 9: [5, 8], 10: [5, 11] };
export const BUY_ODDS = ODDS_PASS;
export const LAY_ODDS = ODDS_DONT;
export const HARD_ODDS = { 4: [7, 1], 6: [9, 1], 8: [9, 1], 10: [7, 1] };
export const VIG_PCT = 5;            // buy / lay: 5% of the bet, charged when it wins (rounded up to the cent)
export const ODDS_MULTIPLIER = 3;    // "The maximum odds bet is 3 times your original bet."
export const BET_INFO = (() => {
  const info = new Array(SLOTS).fill(null);
  const set = (id, o) => { info[id] = o; };
  set(BET_ID.PASS, { kind: 'pass', label: 'Pass line' });
  set(BET_ID.DONT_PASS, { kind: 'dontpass', label: "Don't pass" });
  set(BET_ID.BIG6, { kind: 'big', number: 6, label: 'Big 6' });
  set(BET_ID.BIG8, { kind: 'big', number: 8, label: 'Big 8' });
  set(BET_ID.FIELD, { kind: 'field', label: 'Field' });
  set(BET_ID.COME, { kind: 'come', label: 'Come' });
  set(BET_ID.DONT_COME, { kind: 'dontcome', label: "Don't come" });
  for (const n of NUMBERS) {
    set(BET_ID.COME_POINT[n], { kind: 'comepoint', number: n, label: 'Come ' + n });
    set(BET_ID.DONT_COME_POINT[n], { kind: 'dontcomepoint', number: n, label: "Don't come " + n });
    set(BET_ID.PLACE_WIN[n], { kind: 'placewin', number: n, label: 'Place ' + n });
    set(BET_ID.PLACE_LOSE[n], { kind: 'placelose', number: n, label: 'Place lose ' + n });
    set(BET_ID.BUY[n], { kind: 'buy', number: n, label: 'Buy ' + n });
    set(BET_ID.LAY[n], { kind: 'lay', number: n, label: 'Lay ' + n });
    set(BET_ID.COME_ODDS[n], { kind: 'comeodds', number: n, label: 'Come odds ' + n });
    set(BET_ID.DONT_COME_ODDS[n], { kind: 'dontcomeodds', number: n, label: "Don't come odds " + n });
  }
  set(BET_ID.PASS_ODDS, { kind: 'passodds', label: 'Pass line odds' });
  set(BET_ID.DONT_PASS_ODDS, { kind: 'dontpassodds', label: "Don't pass odds" });
  set(BET_ID.ANY_CRAPS, { kind: 'anycraps', label: 'Any craps' });
  set(BET_ID.ANY_7, { kind: 'any7', label: 'Any seven' });
  set(BET_ID.ANY_2, { kind: 'any2', label: 'Any 2' });
  set(BET_ID.ANY_3, { kind: 'any3', label: 'Any 3' });
  set(BET_ID.ANY_11, { kind: 'any11', label: 'Any 11' });
  set(BET_ID.ANY_12, { kind: 'any12', label: 'Any 12' });
  set(BET_ID.HORN, { kind: 'horn', label: 'Horn' });
  set(BET_ID.HARD4, { kind: 'hard', number: 4, label: 'Hard 4' });
  set(BET_ID.HARD6, { kind: 'hard', number: 6, label: 'Hard 6' });
  set(BET_ID.HARD8, { kind: 'hard', number: 8, label: 'Hard 8' });
  set(BET_ID.HARD10, { kind: 'hard', number: 10, label: 'Hard 10' });
  return info;
})();
const NO_LIMITS = { min: new Array(SLOTS).fill(0), max: new Array(SLOTS).fill(Number.MAX_SAFE_INTEGER) };
class BetError extends Error { constructor(code, message) { super(message); this.code = code; } }

function rulesCheck(state, incoming, lim = NO_LIMITS) {
  const point = state.point || 0;
  const prev = state.bets || new Array(SLOTS).fill(0);
  const out = new Array(SLOTS).fill(0);
  const adjusted = [];
  for (let id = 0; id < SLOTS; id++) {
    let v = Number(incoming[id]) || 0;
    if (!Number.isInteger(v) || v < 0) throw new BetError('BAD_AMOUNT', `Slot ${id}: amounts are whole cents`);
    // the table's limits: at most its maximum; a new bet under its minimum is not taken (a bet already on stays)
    out[id] = Math.min(v, lim.max[id]);
    if (out[id] > 0 && out[id] < lim.min[id] && out[id] !== prev[id]) out[id] = prev[id] < lim.min[id] ? 0 : prev[id];
  }
  const fix = (id, v) => { if (out[id] !== v) out[id] = v; };
  if (point) {
    fix(BET_ID.PASS, prev[BET_ID.PASS]);
    fix(BET_ID.DONT_PASS, Math.min(out[BET_ID.DONT_PASS], prev[BET_ID.DONT_PASS]));
  }
  for (const n of NUMBERS) {
    fix(BET_ID.COME_POINT[n], prev[BET_ID.COME_POINT[n]]);
    fix(BET_ID.DONT_COME_POINT[n], Math.min(out[BET_ID.DONT_COME_POINT[n]], prev[BET_ID.DONT_COME_POINT[n]]));
  }
  const oddsCap = (odds, base, on) => fix(odds, on && out[base] > 0 ? Math.min(out[odds], ODDS_MULTIPLIER * out[base], lim.max[odds]) : 0);
  oddsCap(BET_ID.PASS_ODDS, BET_ID.PASS, !!point);
  oddsCap(BET_ID.DONT_PASS_ODDS, BET_ID.DONT_PASS, !!point);
  for (const n of NUMBERS) {
    oddsCap(BET_ID.COME_ODDS[n], BET_ID.COME_POINT[n], true);
    oddsCap(BET_ID.DONT_COME_ODDS[n], BET_ID.DONT_COME_POINT[n], true);
  }
  for (let id = 0; id < SLOTS; id++) {
    const asked = Number(incoming[id]) || 0;
    if (out[id] !== asked) adjusted.push({ id, asked, set: out[id] });
  }
  return { bets: out, adjusted };
}


const mulDiv = (stake, [num, den]) => Math.floor((stake * num) / den);
const vig = (stake) => Math.ceil((stake * VIG_PCT) / 100);

/**
 * Settles one roll of the dice against the table.
 * @param {{point:number}} state  point before the roll (0 = come-out)
 * @param {number[]} bets         68 stakes in cents, as validated
 * @returns {{ bets:number[], point:number, changePoint:boolean, payout:number, refunds:number, netWin:number,
 *            animations:{id:number, amount:number, win:boolean}[], decisions:{id:number, stake:number, ret:number, how:string}[] }}
 *   payout   money paid for winning bets (with the stake of the bets that come down; staying winners: the win only)
 *   refunds  stakes returned without a decision (pushes, odds that were off)
 *   decisions every bet decided by this roll: stake at risk and what it returned (win: stake + win, push: stake,
 *            lose: 0). A staying winner counts as decided at stake + win, as if paid and placed again.
 */
export function resolveRoll(state, bets, d1, d2) {
  const t = d1 + d2;
  const hard = d1 === d2;
  const P = state.point || 0;
  const comeOut = P === 0;
  const next = bets.slice();
  const decisions = [];
  const animations = [];
  let payout = 0, refunds = 0, netWin = 0;

  let point = P, changePoint = false;
  if (comeOut) { if (NUMBERS.includes(t)) { point = t; changePoint = true; } }
  else if (t === P || t === 7) { point = 0; changePoint = true; }

  const win = (id, amount, stays = false) => {
    const stake = bets[id];
    if (!stake) return;
    amount = Math.max(0, amount);
    netWin += amount;
    if (stays) payout += amount;
    else { payout += stake + amount; next[id] = 0; }
    decisions.push({ id, stake, ret: stake + amount, how: 'win' });
    animations.push({ id, amount: stake, win: true });
  };
  const lose = (id) => {
    const stake = bets[id];
    if (!stake) return;
    next[id] = 0;
    decisions.push({ id, stake, ret: 0, how: 'lose' });
    animations.push({ id, amount: stake, win: false });
  };
  const push = (id, decided = true) => {
    const stake = bets[id];
    if (!stake) return;
    next[id] = 0;
    refunds += stake;
    if (decided) decisions.push({ id, stake, ret: stake, how: 'push' });
  };

  // ---------- line bets ----------
  if (bets[BET_ID.PASS]) {
    if (comeOut) { if (t === 7 || t === 11) win(BET_ID.PASS, bets[BET_ID.PASS]); else if (t === 2 || t === 3 || t === 12) lose(BET_ID.PASS); }
    else if (t === P) win(BET_ID.PASS, bets[BET_ID.PASS]);
    else if (t === 7) lose(BET_ID.PASS);
  }
  if (bets[BET_ID.PASS_ODDS]) {
    if (comeOut) push(BET_ID.PASS_ODDS, false); // odds only ride an established point
    else if (t === P) win(BET_ID.PASS_ODDS, mulDiv(bets[BET_ID.PASS_ODDS], ODDS_PASS[P]));
    else if (t === 7) lose(BET_ID.PASS_ODDS);
  }
  if (bets[BET_ID.DONT_PASS]) {
    if (comeOut) {
      if (t === 2 || t === 3) win(BET_ID.DONT_PASS, bets[BET_ID.DONT_PASS]);
      else if (t === 12) push(BET_ID.DONT_PASS);
      else if (t === 7 || t === 11) lose(BET_ID.DONT_PASS);
    } else if (t === 7) win(BET_ID.DONT_PASS, bets[BET_ID.DONT_PASS]);
    else if (t === P) lose(BET_ID.DONT_PASS);
  }
  if (bets[BET_ID.DONT_PASS_ODDS]) {
    if (comeOut) push(BET_ID.DONT_PASS_ODDS, false);
    else if (t === 7) win(BET_ID.DONT_PASS_ODDS, mulDiv(bets[BET_ID.DONT_PASS_ODDS], ODDS_DONT[P]));
    else if (t === P) lose(BET_ID.DONT_PASS_ODDS);
  }

  // ---------- come / don't come points (settled before the bars move, so a new come point waits a roll) ----------
  for (const n of NUMBERS) {
    const cp = BET_ID.COME_POINT[n], co = BET_ID.COME_ODDS[n];
    if (bets[cp]) { if (t === n) win(cp, bets[cp]); else if (t === 7) lose(cp); }
    if (bets[co]) {
      if (t === n || t === 7) {
        if (comeOut) push(co, false);         // "If the come point is rolled on the come out roll, the come odds do not win but return."
        else if (t === n) win(co, mulDiv(bets[co], ODDS_PASS[n]));
        else lose(co);
      }
    }
    const dcp = BET_ID.DONT_COME_POINT[n], dco = BET_ID.DONT_COME_ODDS[n];
    if (bets[dcp]) { if (t === 7) win(dcp, bets[dcp]); else if (t === n) lose(dcp); }
    if (bets[dco]) { if (t === 7) win(dco, mulDiv(bets[dco], ODDS_DONT[n])); else if (t === n) lose(dco); }
  }

  // ---------- come / don't come bars (wait during the come-out roll) ----------
  if (bets[BET_ID.COME] && !comeOut) {
    if (t === 7 || t === 11) win(BET_ID.COME, bets[BET_ID.COME]);
    else if (t === 2 || t === 3 || t === 12) lose(BET_ID.COME);
    else { next[BET_ID.COME_POINT[t]] += bets[BET_ID.COME]; next[BET_ID.COME] = 0; }
  }
  if (bets[BET_ID.DONT_COME] && !comeOut) {
    if (t === 2 || t === 3) win(BET_ID.DONT_COME, bets[BET_ID.DONT_COME]);
    else if (t === 12) push(BET_ID.DONT_COME);
    else if (t === 7 || t === 11) lose(BET_ID.DONT_COME);
    else { next[BET_ID.DONT_COME_POINT[t]] += bets[BET_ID.DONT_COME]; next[BET_ID.DONT_COME] = 0; }
  }

  // ---------- place, buy, lay, hardways ----------
  for (const n of NUMBERS) {
    const pw = BET_ID.PLACE_WIN[n], pl = BET_ID.PLACE_LOSE[n];
    if (!comeOut) {                                   // "Place bets are inactive during come out rolls."
      if (bets[pw]) { if (t === 7) lose(pw); else if (t === n) win(pw, mulDiv(bets[pw], PLACE_WIN_ODDS[n]), true); }
      if (bets[pl]) { if (t === 7) win(pl, mulDiv(bets[pl], PLACE_LOSE_ODDS[n])); else if (t === n) lose(pl); }
    }
    const by = BET_ID.BUY[n], ly = BET_ID.LAY[n];      // "active even during the come out roll"
    if (bets[by]) { if (t === 7) lose(by); else if (t === n) win(by, mulDiv(bets[by], BUY_ODDS[n]) - vig(bets[by]), true); }
    if (bets[ly]) { if (t === 7) win(ly, mulDiv(bets[ly], LAY_ODDS[n]) - vig(bets[ly])); else if (t === n) lose(ly); }
  }
  for (const [n, hid] of [[4, BET_ID.HARD4], [6, BET_ID.HARD6], [8, BET_ID.HARD8], [10, BET_ID.HARD10]]) {
    if (!bets[hid] || comeOut) continue;               // off on the come-out roll, as the offline copy had it
    if (t === 7) lose(hid);
    else if (t === n) { if (hard) win(hid, mulDiv(bets[hid], HARD_ODDS[n]), true); else lose(hid); }
  }

  // ---------- big 6 / big 8 (always working) ----------
  if (bets[BET_ID.BIG6]) { if (t === 7) lose(BET_ID.BIG6); else if (t === 6) win(BET_ID.BIG6, bets[BET_ID.BIG6], true); }
  if (bets[BET_ID.BIG8]) { if (t === 7) lose(BET_ID.BIG8); else if (t === 8) win(BET_ID.BIG8, bets[BET_ID.BIG8], true); }

  // ---------- one-roll bets ----------
  const one = (id, mult) => { if (!bets[id]) return; if (mult > 0) win(id, mulDiv(bets[id], [mult, 1])); else lose(id); };
  one(BET_ID.FIELD, t === 2 || t === 12 ? 2 : [3, 4, 9, 10, 11].includes(t) ? 1 : 0);
  one(BET_ID.ANY_7, t === 7 ? 4 : 0);
  one(BET_ID.ANY_CRAPS, t === 2 || t === 3 || t === 12 ? 7 : 0);
  one(BET_ID.ANY_2, t === 2 ? 30 : 0);
  one(BET_ID.ANY_3, t === 3 ? 15 : 0);
  one(BET_ID.ANY_11, t === 11 ? 15 : 0);
  one(BET_ID.ANY_12, t === 12 ? 30 : 0);
  if (bets[BET_ID.HORN]) {
    // one quarter on each of 2, 3, 11, 12: the winning quarter pays 30:1 (2, 12) or 15:1 (3, 11), the others lose
    const h = bets[BET_ID.HORN];
    if (t === 2 || t === 12) win(BET_ID.HORN, Math.floor((h * 30) / 4) - (h - Math.floor(h / 4)));
    else if (t === 3 || t === 11) win(BET_ID.HORN, Math.floor((h * 15) / 4) - (h - Math.floor(h / 4)));
    else lose(BET_ID.HORN);
  }

  return { bets: next, point, changePoint, payout, refunds, netWin, animations, decisions };
}


export function recompute(proof, { trace = null } = {}) {
  const f = proof.fair, { point = 0, carried = null, bets } = proof.input;
  const rng = new HmacRng(f.server_seed, f.client_seed, f.nonce, trace);
  const d1 = rng.int(6) + 1;
  const d2 = rng.int(6) + 1;
  let legal = true, error = null;
  if (!Array.isArray(bets) || bets.length !== SLOTS) error = 'the table must list 68 stakes';
  else if (carried) {
    const checked = rulesCheck({ point, bets: carried }, bets);
    legal = checked.bets.every((v, i) => v === bets[i]);
  }
  if (error) return { error, dice: [d1, d2], total: d1 + d2, events: [] };
  const r = resolveRoll({ point }, bets, d1, d2);
  return {
    dice: [d1, d2], total: d1 + d2, legal, point, pointAfter: r.point, changePoint: r.changePoint, after: r.bets,
    decisions: r.decisions, payout: r.payout, refunds: r.refunds, netWin: r.netWin,
    events: [{ kind: 'roll', dice: [d1, d2] }, { kind: 'settle' }],
    ...(legal ? {} : { error: 'the table rolled is not one the rules allow after the roll before' }),
  };
}

export function compare(recorded, c) {
  const diffs = [];
  const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push({ what, recorded: a, computed: b }); };
  same('dice', recorded.dice, c.dice);
  same('point after the roll', recorded.pointAfter, c.pointAfter);
  same('bets decided', recorded.decisions, c.decisions);
  same('chips left on the table', recorded.after, c.after);
  same('paid', recorded.payout, c.payout);
  same('returned without a decision', recorded.refunds, c.refunds);
  return diffs;
}


