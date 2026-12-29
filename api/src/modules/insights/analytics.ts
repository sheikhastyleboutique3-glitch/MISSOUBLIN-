/**
 * Pure statistics for the smart insights. No database, no clock, no randomness: the same input always gives the same output,
 * so every figure on a card can be re-computed by hand. Where there is too little data the answer is null (cannot tell), never a guess.
 */

/** Rules of evidence. Proposals: a card stays hidden until the data behind it is at least this big, so one odd day never makes a "trend". */
export const EVIDENCE = {
  minOrdersForComparison: 8,     // orders in the previous period before a "% change" is shown
  minOrdersForPeakHour: 20,      // completed orders in 28 days before a "best hour" is named
  minWeeksForForecast: 3,        // non-empty full weeks before a forecast is offered
  minOrdersForRate: 10,          // orders before a cancellation/refusal rate is judged
  rateJumpPoints: 10,            // a rate this many points above its own 28-day baseline is flagged
  runoutDaysWarning: 3,          // stock that will last fewer days than this at the recent selling pace is flagged
  lowStockUnits: 5,              // or this many units or fewer
  slowAcceptMinutes: 15,         // average minutes a merchant takes to accept an order
  waitingOrderMinutes: 10,       // a pending order older than this is flagged now
  supportOverdueHours: 24,
  approvalWaitingDays: 2,
  minReviewsForRating: 5,
  concentrationShare: 50,        // one merchant with more than this % of the value
  merchantRefusalPct: 25,        // a merchant that cancels or refuses at least this % of its orders (10 or more orders)
  waitingDriverMinutes: 15,      // a ready order with no driver for longer than this
  ratingLow: 3.5,                // average rating (out of 5) under which a merchant is told to look into it
} as const;

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Percent change from `prev` to `cur`; null when there is nothing to compare with (prev is 0 or missing). */
export function pctChange(cur: number, prev: number): number | null {
  if (!(prev > 0)) return null;
  return round1(((cur - prev) / prev) * 100);
}

/** Forecast for next week from the last full weeks: the average, and the lowest and highest of those weeks as the honest range. */
export function weeklyForecast(weeks: number[]): { expected: number; low: number; high: number; weeksUsed: number } | null {
  const used = weeks.filter(w => w > 0);
  if (used.length < EVIDENCE.minWeeksForForecast) return null;
  const sum = used.reduce((a, b) => a + b, 0);
  return { expected: Math.round(sum / used.length), low: Math.min(...used), high: Math.max(...used), weeksUsed: used.length };
}

/** The busiest hour of the day from 24 counts, and the share of orders that fall in that hour and the two around it. */
export function peakHour(perHour: number[]): { hour: number; sharePct: number } | null {
  const total = perHour.reduce((a, b) => a + b, 0);
  if (perHour.length !== 24 || total < EVIDENCE.minOrdersForPeakHour) return null;
  let best = 0;
  for (let h = 1; h < 24; h++) if (perHour[h] > perHour[best]) best = h;
  return { hour: best, sharePct: Math.round((perHour[best] / total) * 100) };
}

/** Days the stock will last at the recent selling pace (units sold over `windowDays`). null when nothing was sold: no pace to extrapolate. */
export function runoutDays(stock: number, soldInWindow: number, windowDays: number): number | null {
  if (!(soldInWindow > 0) || !(windowDays > 0)) return null;
  return round1(stock / (soldInWindow / windowDays));
}

export interface Factor { key: string; value: number; weight: number }
export type Band = 'excellent' | 'good' | 'watch' | 'risky';
/**
 * The health score is a weighted average of the factors that could be measured (each 0 to 100), so a missing factor is left out, never counted as 0.
 * With fewer than two measurable factors there is no score: null. Housekeeping factors (an empty ticket queue is not performance) cannot make a score on their own:
 * at least one factor named in `core` must be measured, otherwise a company with no orders would show a perfect 100.
 */
export function healthScore(factors: Factor[], core?: string[]): { score: number | null; band: Band | null; factors: Factor[] } {
  const ok = factors.filter(f => Number.isFinite(f.value) && f.weight > 0).map(f => ({ ...f, value: Math.max(0, Math.min(100, round1(f.value))) }));
  if (ok.length < 2 || (core && !ok.some(f => core.includes(f.key)))) return { score: null, band: null, factors: ok };
  const w = ok.reduce((a, f) => a + f.weight, 0);
  const score = Math.round(ok.reduce((a, f) => a + f.value * f.weight, 0) / w);
  return { score, band: score >= 85 ? 'excellent' : score >= 70 ? 'good' : score >= 50 ? 'watch' : 'risky', factors: ok };
}

/** Maps a measure to 0-100: `best` or better scores 100, `worst` or worse scores 0, linear in between. Works for either direction. */
export function scale(x: number, best: number, worst: number): number {
  if (best === worst) return 100;
  const v = ((x - worst) / (best - worst)) * 100;
  return Math.max(0, Math.min(100, v));
}
