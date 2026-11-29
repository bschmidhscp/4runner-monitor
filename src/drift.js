import { DRIFT_RULES } from './rules.js';

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

export function detectDrift(summaries, rules = DRIFT_RULES) {
  const sorted = [...summaries].sort((a, b) => (a.id < b.id ? -1 : 1));
  const flags = [];
  for (const r of rules) {
    const v = sorted.map((s) => s[r.metric]).filter((x) => x != null);
    if (v.length < 15) continue;
    const recent = mean(v.slice(-10)), baseline = mean(v.slice(0, -10));
    const gap = recent - baseline, limit = r.relative ? r.limit * Math.abs(baseline) : r.limit;
    if (Math.abs(gap) <= limit || (r.dir === 'up' && gap < 0) || (r.dir === 'down' && gap > 0)) continue;
    const f = (x) => Math.round(x * 10) / 10;
    flags.push({ metric: r.metric, recent: f(recent), baseline: f(baseline),
      message: `${r.label} drifted from ${f(baseline)}${r.unit} to ${f(recent)}${r.unit}. ${r.hint}` });
  }
  return flags;
}
