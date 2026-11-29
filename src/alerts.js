import { ALERT_RULES } from './rules.js';

export function createAlertEngine(rules = ALERT_RULES) {
  const since = new Map(); // rule id -> ms the condition first became true
  let startedAt = null, baseline = null;
  return {
    update(s) {
      if (startedAt === null && s.rpm > 400) startedAt = s.t;
      if (baseline === null && s.dtcs) baseline = s.dtcs;
      const ctx = {
        engineRunningMs: startedAt === null ? null : s.t - startedAt,
        warm: s.coolantF != null && s.coolantF >= 170,
        newDtcs: s.dtcs && baseline ? s.dtcs.filter((d) => !baseline.includes(d)) : [],
      };
      const active = [];
      for (const r of rules) {
        const v = r.when(s, ctx) ? r.metric(s, ctx) : null;
        if (v == null || !r.test(v)) { since.delete(r.id); continue; }
        if (!since.has(r.id)) since.set(r.id, s.t);
        if (s.t - since.get(r.id) >= r.sustainMs) active.push({ id: r.id, level: r.level, message: r.message(v), value: v });
      }
      return active;
    },
  };
}
