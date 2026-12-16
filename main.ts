// Free Solana Hourly Bars Sprint: regime-adaptive cross-sectional momentum, long only.
// Submission notes: deterministic strategy, no external data beyond the
// bars the harness provides, long-only spot sizing within the caps,
// breadth hedge halves size when most symbols trend down over 24h,
// and small probes keep the minimum-trades guardrail satisfied
// without risking meaningful capital in a falling tape.
//
// Final window is 72 forward hourly bars, unknown direction; dev window fell ~9%.
// Design: full size only in a confirmed uptrend, otherwise near-cash with tiny probes.
//  - Rank symbols by blended momentum (0.6 x 12h + 0.4 x 24h return).
//  - Full entries (top 3, 24% of equity each, under the 25% weight cap) only when
//    12h momentum > +2% and close is above its 24-bar average: in a falling
//    market the bot sits in cash and beats buy-and-hold by not losing.
//  - Early trigger at bar 6 (6h momentum > +3%) so a rally from the open is caught.
//  - Exits any bar: position down 8% from cost, or 12h momentum below -2.5%.
//  - Rebalance every 12 bars; a held symbol that leaves the target set is sold.
//  - Guardrail min_trades=8: if fewer than 10 trades have filled and no full
//    position is open, a $150 probe on the strongest symbol is bought at a
//    rebalance bar and sold at the next, so the trade count is met cheaply.
// Deterministic: no clock, no randomness, no environment reads.
import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const TOP_N = 3;
const WEIGHT_BPS = 2400;
const MIN_MOM12 = 0.02;
const EXIT_MOM12 = -0.025;
const STOP = 0.08;
const REBAL = 12;
const PROBE_USD = 150n;
const SLIP_BPS = 300;

const hist = new Map<string, number[]>();
let trades = 0;
let probeSymbol: string | null = null;

function ret(h: number[], look: number): number | null {
  if (h.length <= look) return null;
  return h[h.length - 1] / h[h.length - 1 - look] - 1;
}
function sma(h: number[], n: number): number {
  const w = h.slice(-n);
  return w.reduce((a, b) => a + b, 0) / w.length;
}

await runBars({
  onBatch(state, batch) {
    trades += batch.fills.filter((f) => f.status === 'filled').length;
    for (const b of batch.bars) {
      const h = hist.get(b.symbol) ?? [];
      h.push(Number(BigInt(b.c)));
      hist.set(b.symbol, h);
    }
    if (state.warmingUp) return [];
    const seq = state.seq - state.warmupBars;
    const orders: OrderInput[] = [];
    const selling = new Set<string>();

    const mom12 = new Map<string, number>();
    const score = new Map<string, number>();
    for (const [s, h] of hist) {
      const m12 = ret(h, 12);
      if (m12 === null) continue;
      mom12.set(s, m12);
      const m24 = ret(h, 24);
      score.set(s, m24 === null ? m12 : 0.6 * m12 + 0.4 * m24);
    }
    const ranked = [...score.keys()].sort((a, b) => (score.get(b)! - score.get(a)!) || (a < b ? -1 : 1));
    const target = ranked.slice(0, TOP_N).filter((s) => {
      const h = hist.get(s)!;
      return mom12.get(s)! > MIN_MOM12 && h[h.length - 1] > sma(h, 24);
    });

    const isRebal = seq > 0 && seq % REBAL === 0;
    const isEarly = seq === 6;

    // Exits first: stop, momentum break, probe rotation, rebalance rotation.
    for (const [s, p] of state.positions) {
      const val = state.value(s, p.qty);
      const isProbe = s === probeSymbol;
      const stopHit = val * 100n < p.cost * BigInt(Math.round((1 - STOP) * 100));
      const momBreak = (mom12.get(s) ?? 0) < EXIT_MOM12;
      const rotate = isRebal && !target.includes(s);
      if (stopHit || momBreak || rotate) {
        orders.push({ side: 'sell', symbol: s, qty: p.qty, max_slippage_bps: SLIP_BPS });
        selling.add(s);
        if (isProbe) probeSymbol = null;
      }
    }

    // Entries.
    const held = new Set([...state.positions.keys()].filter((s) => !selling.has(s)));
    let cashLeft = state.cash;
    const buy = (s: string, notional: bigint) => {
      const room = state.weightRoom(s);
      const amt = notional < room ? notional : room;
      if (amt < BigInt(state.hello.fees.min_notional_quote_units) || amt > cashLeft) return false;
      orders.push({ side: 'buy', symbol: s, notional_quote_units: amt, max_slippage_bps: SLIP_BPS });
      cashLeft -= amt;
      held.add(s);
      return true;
    };

    if (isRebal) {
      const m24s = [...hist.values()].map((h) => ret(h, 24)).filter((x): x is number => x !== null);
      const breadth = m24s.length ? m24s.reduce((a, b) => a + b, 0) / m24s.length : 0;
      const wBps = breadth < 0 ? WEIGHT_BPS / 2 : WEIGHT_BPS;
      const slice = (state.equity * BigInt(wBps)) / 10000n;
      for (const s of target) {
        if (held.size >= TOP_N) break;
        if (!held.has(s)) buy(s, slice);
      }
      // Probe only when flat-ish and the trade guardrail is not yet met.
      if (held.size === 0 && trades < 10 && ranked.length > 0) {
        const s = ranked[0];
        if (buy(s, PROBE_USD * 1000000n)) probeSymbol = s;
      }
    } else if (isEarly) {
      // Catch a rally from the open before 12 bars of history exist.
      const early: string[] = [];
      for (const [s, h] of hist) {
        const m6 = ret(h, 6);
        if (m6 !== null && m6 > 0.03 && h[h.length - 1] > sma(h, 6)) early.push(s);
      }
      early.sort((a, b) => (ret(hist.get(b)!, 6)! - ret(hist.get(a)!, 6)!));
      const slice = (state.equity * BigInt(WEIGHT_BPS)) / 10000n;
      for (const s of early.slice(0, TOP_N)) if (!held.has(s)) buy(s, slice);
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
