// Simulated lives for checking the pattern finder: independent signals that still share weekdays, seasons and carry-over.
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const normal = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export const dates = (n, end = '2026-12-29') => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${end}T00:00:00Z`) - (n - 1 - i) * 864e5).toISOString().slice(0, 10));
/** One made-up signal: weekday habits, a slow wave, day-to-day carry-over and noise. */
export function series(r, n, { carry = 0.4, week = 0.6, wave = 0.6 } = {}) {
  const wd = Array.from({ length: 7 }, () => normal(r) * week), phase = r() * 6.28, period = 60 + r() * 90, slope = normal(r) * wave; let last = 0;
  return Array.from({ length: n }, (_, i) => { last = carry * last + normal(r) * Math.sqrt(1 - carry ** 2); return last + wd[i % 7] + wave * Math.sin(phase + 6.28 * i / period) + slope * i / n; });
}
const base = { lever: false, outcome: false, logged: false, kind: 'amount', moves: ['up', 'down'], more: 'more' };
export function world(seed, { n = 90, levers = 14, yesno = 6, outcomes = 7, missing = 0.15, effects = [], ...shape } = {}) {
  const r = rng(seed), d = dates(n), raw = {}, out = [];
  const keep = xs => new Map(d.flatMap((x, i) => r() < missing ? [] : [[x, xs[i]]]));
  for (let k = 0; k < levers; k++) { const plain = series(r, n, shape), xs = plain.map(v => k < yesno ? (v > 0.4 ? 1 : 0) : v); raw[`l${k}`] = xs; out.push({ ...base, id: `l${k}`, label: `l${k}`, family: `l${k}`, area: 'habits', when: k % 3 ? 'day' : 'night', lever: true, kind: k < yesno ? 'yesno' : 'amount', values: keep(k < yesno ? xs : xs.map(v => 100 + 20 * v)) }); }
  for (let k = 0; k < outcomes; k++) { const xs = series(r, n, shape); for (const [l, o, size] of effects) if (o === k) { xs.forEach((_, i) => { xs[i] += size * raw[`l${l}`][i]; }); }
    out.push({ ...base, id: `o${k}`, label: `o${k}`, family: `o${k}`, area: 'mind', when: 'day', outcome: true, better: 'up', values: keep(xs) }); }
  return out;
}
