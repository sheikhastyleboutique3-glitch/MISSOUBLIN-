/**
 * Pure payroll rule evaluation. All amounts are integer centimes. The engine knows NO statutory rate or bracket:
 * it only applies rules a company has entered and had approved. Rules run in `seq` order and may refer to
 * the results of earlier rules (and of the built-in pre-rule line `absence`).
 */
export interface Bracket { upTo: number | null; rate: number }
/**
 * Optional steps after a bracket calculation, in this order. All are values entered by the company (none is built in):
 * 1. roundBaseDownTo: the base is rounded down to a multiple of this amount (DZD) before the brackets.
 * 2. abatement: the tax is reduced by pct % of itself, but by at least `min` and at most `max` (DZD), never below zero.
 * 3. exemptUpTo: when the base is at or below this amount (DZD), the result is zero.
 * 4. smoothing: when from < base <= to (DZD), the result becomes tax x multiplier - minus (DZD), never below zero.
 */
export interface Adjust { roundBaseDownTo?: number; abatement?: { pct: number; min: number; max: number }; exemptUpTo?: number; smoothing?: { from: number; to: number; multiplier: number; minus: number } }
export interface RuleDef {
  seq: number; code: string; label: string; kind: 'earning' | 'deduction' | 'employer_cost'; calc: 'percent' | 'fixed' | 'brackets';
  base: { from: 'gross' | 'base_salary'; subtract: string[] }; value: number | null; brackets: Bracket[] | null;
  min: number | null; max: number | null; statutory: boolean; legalReference: string | null; adjust?: Adjust | null;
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

/** A bracket tax with its optional adjustments (see Adjust). Integer centimes in and out. */
export function adjustedBracketTax(baseCents: number, brackets: Bracket[], a?: Adjust | null): number {
  let base = baseCents;
  if (a?.roundBaseDownTo) { const step = Math.round(a.roundBaseDownTo * 100); base = Math.floor(base / step) * step; }
  let tax = bracketTax(base, brackets);
  if (a?.abatement) { const cut = Math.min(Math.max((tax * a.abatement.pct) / 100, a.abatement.min * 100), a.abatement.max * 100); tax = Math.max(0, tax - cut); }
  if (a?.exemptUpTo !== undefined && base <= a.exemptUpTo * 100) return 0;
  if (a?.smoothing && base > a.smoothing.from * 100 && base <= a.smoothing.to * 100) tax = Math.max(0, tax * a.smoothing.multiplier - a.smoothing.minus * 100);
  return roundHalfUp(tax);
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
      : adjustedBracketTax(basis, r.brackets ?? [], r.adjust);
    if (r.min !== null) amount = Math.max(amount, roundHalfUp(r.min * 100));
    if (r.max !== null) amount = Math.min(amount, roundHalfUp(r.max * 100));
    results[r.code] = amount;
    if (r.kind === 'earning') gross += amount;
    lines.push({ code: r.code, label: r.label, kind: r.kind, amountCents: amount, basisCents: basis, seq: r.seq });
  }
  return { lines, grossCents: gross };
}

/** Returns an error code, or null when the rule definition is acceptable. `earlier` are the codes of rules with a lower seq. */
export function validateAdjust(a: Adjust | null | undefined): boolean {
  if (!a) return true;
  const pos = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (a.roundBaseDownTo !== undefined && (!pos(a.roundBaseDownTo) || a.roundBaseDownTo === 0)) return false;
  if (a.exemptUpTo !== undefined && !pos(a.exemptUpTo)) return false;
  if (a.abatement && (!pos(a.abatement.pct) || a.abatement.pct > 100 || !pos(a.abatement.min) || !pos(a.abatement.max) || a.abatement.min > a.abatement.max)) return false;
  if (a.smoothing && (!pos(a.smoothing.from) || !pos(a.smoothing.to) || a.smoothing.from >= a.smoothing.to || !pos(a.smoothing.multiplier) || a.smoothing.multiplier > 100 || !pos(a.smoothing.minus))) return false;
  return true;
}

export function validateRuleDef(d: Pick<RuleDef, 'code' | 'calc' | 'value' | 'brackets' | 'base' | 'statutory' | 'legalReference' | 'min' | 'max'> & { adjust?: Adjust | null }, earlier: string[]): string | null {
  if (RESERVED_CODES.includes(d.code)) return 'reserved_rule_code';
  if (d.statutory && (!d.legalReference || d.legalReference.trim().length < 3)) return 'legal_reference_required';
  const allowed = new Set([...earlier, 'absence']);
  if (d.base.subtract.some(c => !allowed.has(c))) return 'unknown_base_reference';
  if (d.min !== null && d.max !== null && d.min > d.max) return 'invalid_rule';
  if (d.adjust && d.calc !== 'brackets') return 'invalid_rule';
  if (!validateAdjust(d.adjust)) return 'invalid_rule';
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
