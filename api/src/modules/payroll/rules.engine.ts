/**
 * Pure payroll rule evaluation. All amounts are integer centimes. The engine knows NO statutory rate or bracket:
 * it only applies rules a company has entered and had approved. Rules run in `seq` order and may refer to
 * the results of earlier rules (and of the built-in pre-rule line `absence`).
 */
export interface Bracket { upTo: number | null; rate: number }
export interface RuleDef {
  seq: number; code: string; label: string; kind: 'earning' | 'deduction' | 'employer_cost'; calc: 'percent' | 'fixed' | 'brackets';
  base: { from: 'gross' | 'base_salary'; subtract: string[] }; value: number | null; brackets: Bracket[] | null;
  min: number | null; max: number | null; statutory: boolean; legalReference: string | null;
}
export interface EngineLine { code: string; label: string; kind: RuleDef['kind']; amountCents: number; basisCents: number; seq: number }
export const RESERVED_CODES = ['absence', 'overtime', 'base_salary', 'advance_recovery'];

const roundHalfUp = (n: number) => Math.round(n + Number.EPSILON);

export function bracketTax(baseCents: number, brackets: Bracket[]): number {
  let prev = 0, total = 0;
  for (const b of brackets) {
    const upper = b.upTo === null ? Infinity : b.upTo * 100;
    const slice = Math.max(0, Math.min(baseCents, upper) - prev);
    total += (slice * b.rate) / 100;
    if (baseCents <= upper) break;
    prev = upper;
  }
  return roundHalfUp(total);
}

export function applyRules(rules: RuleDef[], input: { baseSalaryCents: number; grossCents: number; preLines?: Record<string, number> }) {
  let gross = input.grossCents;
  const results: Record<string, number> = { ...(input.preLines ?? {}) };
  const lines: EngineLine[] = [];
  for (const r of [...rules].sort((a, b) => a.seq - b.seq)) {
    const from = r.base.from === 'gross' ? gross : input.baseSalaryCents;
    const basis = Math.max(0, from - r.base.subtract.reduce((s, c) => s + (results[c] ?? 0), 0));
    let amount = r.calc === 'percent' ? roundHalfUp((basis * (r.value ?? 0)) / 100)
      : r.calc === 'fixed' ? roundHalfUp((r.value ?? 0) * 100)
      : bracketTax(basis, r.brackets ?? []);
    if (r.min !== null) amount = Math.max(amount, roundHalfUp(r.min * 100));
    if (r.max !== null) amount = Math.min(amount, roundHalfUp(r.max * 100));
    results[r.code] = amount;
    if (r.kind === 'earning') gross += amount;
    lines.push({ code: r.code, label: r.label, kind: r.kind, amountCents: amount, basisCents: basis, seq: r.seq });
  }
  return { lines, grossCents: gross };
}

/** Returns an error code, or null when the rule definition is acceptable. `earlier` are the codes of rules with a lower seq. */
export function validateRuleDef(d: Pick<RuleDef, 'code' | 'calc' | 'value' | 'brackets' | 'base' | 'statutory' | 'legalReference' | 'min' | 'max'>, earlier: string[]): string | null {
  if (RESERVED_CODES.includes(d.code)) return 'reserved_rule_code';
  if (d.statutory && (!d.legalReference || d.legalReference.trim().length < 3)) return 'legal_reference_required';
  const allowed = new Set([...earlier, 'absence']);
  if (d.base.subtract.some(c => !allowed.has(c))) return 'unknown_base_reference';
  if (d.min !== null && d.max !== null && d.min > d.max) return 'invalid_rule';
  if (d.calc === 'percent') return d.value === null || d.value < 0 || d.value > 100 ? 'invalid_rule' : null;
  if (d.calc === 'fixed') return d.value === null || d.value < 0 ? 'invalid_rule' : null;
  const b = d.brackets;
  if (!b || !b.length) return 'invalid_brackets';
  for (let i = 0; i < b.length; i++) {
    const last = i === b.length - 1;
    if (b[i].rate < 0 || b[i].rate > 100) return 'invalid_brackets';
    if (last ? b[i].upTo !== null : b[i].upTo === null || b[i].upTo! <= (i ? b[i - 1].upTo! : 0)) return 'invalid_brackets';
  }
  return null;
}
