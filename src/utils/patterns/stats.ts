/**
 * The arithmetic behind Patterns. Pure and seeded, so the same days always give the same answer.
 *
 * Daily life data breaks ordinary correlation in three ways, and each has an answer here:
 * - Weekly routines and slow drift (a term, a season) make unrelated things move together: both are fitted and removed
 *   before anything is compared (`calendarTerms`, `residuals`).
 * - Neighbouring days resemble each other, so 60 days are worth fewer than 60: `effectiveDays`.
 * - Comparing hundreds of pairs always turns up some by luck: `falseDiscovery`.
 */
export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
export const sd = (xs: number[]) => { if (xs.length < 2) return 0; const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)); };
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const at = (sorted.length - 1) * q, low = Math.floor(at), rest = at - low;
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * rest;
}

/** Average ranks (ties share one), scaled to 0..1, so one extreme day can't make a pattern. */
export function ranks(xs: number[]): number[] {
  const order = xs.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]), out = new Array<number>(xs.length);
  for (let i = 0; i < order.length;) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = ((i + j) / 2 + 0.5) / xs.length;
    i = j + 1;
  }
  return out;
}

export function pearson(a: number[], b: number[]): number {
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da > 1e-12 && db > 1e-12 ? clamp(num / Math.sqrt(da * db), -1, 1) : 0;
}

/** Days since 1970 for a YYYY-MM-DD date, whatever the time zone. */
export const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
/** 0 = Sunday. 1970-01-01 was a Thursday. */
export const weekdayOfDay = (day: number) => (((day + 4) % 7) + 7) % 7;
export const dateOfDay = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** Fewest days a full weekday adjustment is worth; below it only weekend and weekday are told apart. */
const FULL_WEEKDAYS = 28;
/** A bend is allowed this often in the slow trend, so a day is compared with the weeks around it. */
const TREND_DAYS = 28;
/** Columns that describe where each day sits in the week and in the longer run of time. */
export function calendarTerms(days: number[]): number[][] {
  const first = Math.min(...days), last = Math.max(...days), span = Math.max(1, last - first), full = days.length >= FULL_WEEKDAYS;
  const present = new Set(days.map(weekdayOfDay));
  const knots: number[] = [];
  // One bend for every 28 days, and never more than the days can support.
  const bends = Math.min(Math.floor(span / TREND_DAYS) - 1, Math.floor(days.length / 18) - 1);
  for (let k = 1; k <= bends; k++) knots.push(first + span * k / (bends + 1));
  return days.map(day => {
    const wd = weekdayOfDay(day), t = (day - first) / span;
    const week = full ? [1, 2, 3, 4, 5, 6].filter(d => present.has(d)).map(d => wd === d ? 1 : 0) : [wd === 0 || wd === 6 ? 1 : 0];
    return [1, ...week, t, ...knots.map(k => Math.max(0, day - k) / span)];
  });
}

/** What is left of y once the columns are accounted for (least squares with a whisper of ridge for safety). */
export function residuals(y: number[], columns: number[][]): number[] {
  const p = columns[0]?.length || 0, a = Array.from({ length: p }, () => new Array<number>(p + 1).fill(0));
  for (let i = 0; i < y.length; i++) for (let r = 0; r < p; r++) {
    const v = columns[i][r];
    if (!v) continue;
    for (let c = 0; c < p; c++) a[r][c] += v * columns[i][c];
    a[r][p] += v * y[i];
  }
  for (let r = 0; r < p; r++) a[r][r] += 1e-7 * (a[r][r] || 1);
  for (let c = 0; c < p; c++) {
    let pivot = c;
    for (let r = c + 1; r < p; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    if (Math.abs(a[c][c]) < 1e-12) continue;
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      if (f) for (let k = c; k <= p; k++) a[r][k] -= f * a[c][k];
    }
  }
  const beta = a.map((row, i) => Math.abs(row[i]) < 1e-12 ? 0 : row[p] / row[i]);
  return y.map((v, i) => v - columns[i].reduce((sum, x, k) => sum + x * beta[k], 0));
}

/**
 * How many independent days a run of days is worth (Bartlett). When both sides carry over from one day to the next,
 * chance alone lines them up more easily, so the evidence counts for less. Never credits more days than there are.
 */
export function effectiveDays(days: number[], a: number[], b: number[]): number {
  const n = days.length, at = new Map(days.map((d, i) => [d, i]));
  const va = a.reduce((s, x) => s + x * x, 0) / n, vb = b.reduce((s, x) => s + x * x, 0) / n;
  if (!va || !vb) return n;
  let sum = 0;
  for (let lag = 1; lag <= Math.min(10, Math.floor(n / 4)); lag++) {
    let ca = 0, cb = 0, pairs = 0;
    for (let i = 0; i < n; i++) {
      const j = at.get(days[i] + lag);
      if (j === undefined) continue;
      ca += a[i] * a[j]; cb += b[i] * b[j]; pairs++;
    }
    if (pairs < 8) continue;
    sum += (1 - lag / n) * (ca / pairs / va) * (cb / pairs / vb);
  }
  return clamp(n / (1 + 2 * sum), n / 5, n);
}

function logGamma(x: number): number {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, ser = 1.000000000190015;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  for (const v of c) ser += v / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
/** Regularized incomplete beta function, by continued fraction. */
function incompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  const fraction = (a: number, b: number, x: number) => {
    let c = 1, d = 1 - (a + b) * x / (a + 1);
    d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
    let h = d;
    for (let m = 1; m <= 200; m++) {
      for (const v of [m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)), -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1))]) {
        d = 1 + v * d; d = 1 / (Math.abs(d) < 1e-30 ? 1e-30 : d);
        c = 1 + v / c; if (Math.abs(c) < 1e-30) c = 1e-30;
        h *= d * c;
      }
      if (Math.abs(d * c - 1) < 1e-10) break;
    }
    return h;
  };
  return x < (a + 1) / (a + b + 2) ? front * fraction(a, b, x) / a : 1 - front * fraction(b, a, 1 - x) / b;
}
/** Two-sided p-value of a t statistic. */
export const tTest = (t: number, df: number) => df <= 0 ? 1 : incompleteBeta(df / 2, 0.5, df / (df + t * t));
/** Upper-tail p-value of an F statistic. */
export const fTest = (f: number, d1: number, d2: number) => f <= 0 || d2 <= 0 ? 1 : incompleteBeta(d2 / 2, d1 / 2, d2 / (d2 + d1 * f));
/** The t value with this much two-sided probability outside it. */
export function tCritical(p: number, df: number): number {
  let lo = 0, hi = 200;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (tTest(mid, df) > p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

export interface Link { r: number; p: number; n: number; effective: number }
/** How strongly two things move together once the calendar (and anything in `also`) is accounted for. */
export function linkBetween(days: number[], x: number[], y: number[], also: number[][] = []): Link {
  const n = days.length, columns = calendarTerms(days).map((row, i) => [...row, ...also.map(c => c[i])]);
  const rx = residuals(ranks(x), columns), ry = residuals(ranks(y), columns), r = pearson(rx, ry);
  // A side the calendar explains completely (class on Mondays, say) has nothing left to compare.
  const left = sd(rx) / Math.max(1e-9, sd(ranks(x)));
  if (left < 0.12) return { r: 0, p: 1, n, effective: 0 };
  const effective = effectiveDays(days, rx, ry), df = effective - columns[0].length - 1;
  if (df < 5) return { r, p: 1, n, effective };
  return { r, p: tTest(Math.abs(r) * Math.sqrt(df / Math.max(1e-9, 1 - r * r)), df), n, effective };
}

/**
 * Benjamini–Hochberg, with weights: the share of findings at this level or better expected to be luck. A weight above 1
 * goes to pairs there was good reason to expect; weights are scaled to average 1, so the overall guarantee holds.
 */
export function falseDiscovery(ps: number[], weights: number[] = ps.map(() => 1)): number[] {
  const m = ps.length, scale = m / Math.max(1e-9, weights.reduce((a, b) => a + b, 0));
  const order = ps.map((p, i) => ({ i, p: Math.min(1, p / (weights[i] * scale)) })).sort((a, b) => a.p - b.p), out = new Array<number>(m);
  let best = 1;
  for (let k = m - 1; k >= 0; k--) { best = Math.min(best, order[k].p * m / (k + 1)); out[order[k].i] = best; }
  return out;
}

/** A small seeded generator (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const seedOf = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };

/** A 90% range for a difference between two groups of days, resampling whole weeks so neighbouring days stay together. */
export function rangeOfDifference(days: number[], values: number[], group: Array<1 | 0 | undefined>, seed: number, rounds = 500): [number, number] | undefined {
  const weeks = new Map<number, number[]>();
  days.forEach((d, i) => { const w = Math.floor((d + 3) / 7); const list = weeks.get(w); if (list) list.push(i); else weeks.set(w, [i]); });
  const blocks = [...weeks.values()], random = seeded(seed), found: number[] = [];
  if (blocks.length < 3) return undefined;
  for (let k = 0; k < rounds; k++) {
    let hi = 0, hn = 0, lo = 0, ln = 0;
    for (let b = 0; b < blocks.length; b++) for (const i of blocks[Math.floor(random() * blocks.length)]) {
      if (group[i] === 1) { hi += values[i]; hn++; } else if (group[i] === 0) { lo += values[i]; ln++; }
    }
    if (hn && ln) found.push(hi / hn - lo / ln);
  }
  if (found.length < rounds / 2) return undefined;
  found.sort((a, b) => a - b);
  return [quantile(found, 0.05), quantile(found, 0.95)];
}
