import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { adjustedBracketTax, applyRules, validateRuleDef } from '../src/modules/payroll/rules.engine';
import { ruleFromRow } from '../src/modules/payroll/payroll-runs.service';
import { IRG_ADJUST, IRG_BRACKETS, PAYROLL_DRAFT, algeriaPack } from '../src/modules/settings/algeria-pack';

const dzd = (n: number) => Math.round(n * 100);
const irg = (taxable: number) => adjustedBracketTax(dzd(taxable), IRG_BRACKETS, IRG_ADJUST) / 100;

describe('IRG as data: the published worked examples', () => {
  it('matches the examples of the sources (monthly taxable income after 9 % CNAS)', () => {
    expect(irg(45500)).toBe(4585);   // 50 000 gross: (40 000-20 000)x23% + 5 500x27% = 6 085, abatement capped at 1 500
    expect(irg(54600)).toBe(7042);   // 60 000 gross, the second published example
  });
  it('is zero up to 30 000, smoothed between 30 000 and 35 000 without a jump, and follows the scale above', () => {
    expect(irg(30000)).toBe(0); expect(irg(27300)).toBe(0);
    expect(irg(32000)).toBe(957.85); // kept to the centime (rounding to the dinar is for the accountant to confirm)                         // (12 000x23% = 2 760, -1 104) x 137/51 - 27 925/8
    expect(Math.abs(irg(35000) - irg(35010))).toBeLessThan(5);     // the band joins the scale at 35 000
    expect(irg(35010)).toBe(2071.38);                       // 15 010x23% = 3 452.3, -1 380.92
  });
  it('the base is rounded down to 10 DA before the scale; the abatement never makes tax negative', () => {
    expect(irg(45509)).toBe(irg(45500));
    expect(adjustedBracketTax(dzd(20500), IRG_BRACKETS, { abatement: { pct: 40, min: 1000, max: 1500 } })).toBe(0);   // 115 of tax minus at least 1 000
  });
  it('a whole payslip: CNAS 9 %, IRG on what is left, employer cost apart', () => {
    const rules = PAYROLL_DRAFT.rules.map((r, i) => ({ seq: i + 1, code: r.code, label: r.label, kind: r.kind as any, calc: r.calc as any, base: { from: 'gross' as const, subtract: (r as any).subtract ?? [] },
      value: (r as any).value ?? null, brackets: (r as any).brackets ?? null, adjust: (r as any).adjust ?? null, min: null, max: null, statutory: true, legalReference: r.legalReference }));
    const out = applyRules(rules, { baseSalaryCents: dzd(50000), grossCents: dzd(50000) });
    expect(Object.fromEntries(out.lines.map(l => [l.code, l.amountCents / 100]))).toEqual({ cnas_salarie: 4500, irg: 4585, cnas_employeur: 13000 });
  });
  it('adjustments are only for brackets and must make sense', () => {
    const base = { code: 'x', calc: 'brackets' as const, value: null, brackets: IRG_BRACKETS, base: { from: 'gross' as const, subtract: [] }, statutory: false, legalReference: null, min: null, max: null };
    expect(validateRuleDef({ ...base, adjust: IRG_ADJUST }, [])).toBe(null);
    expect(validateRuleDef({ ...base, calc: 'percent', value: 9, brackets: null, adjust: { exemptUpTo: 1 } }, [])).toBe('invalid_rule');
    expect(validateRuleDef({ ...base, adjust: { abatement: { pct: 40, min: 2000, max: 1500 } } }, [])).toBe('invalid_rule');
    expect(validateRuleDef({ ...base, adjust: { smoothing: { from: 35000, to: 30000, multiplier: 2, minus: 1 } } }, [])).toBe('invalid_rule');
    expect(validateRuleDef({ ...base, adjust: { roundBaseDownTo: 0 } }, [])).toBe('invalid_rule');
  });
  it('every item names at least one public source', () => {
    for (const i of algeriaPack()) { expect(i.sources.length).toBeGreaterThan(0); for (const s of i.sources) expect(s.url).toMatch(/^https:\/\//); }
  });
});

let t: Awaited<ReturnType<typeof setup>>;
const http = () => request(t.app.getHttpServer());
const login = async (e: string) => (await http().post('/v1/auth/login').send({ identifier: e, password: PW })).body.accessToken as string;
const P = '/v1/settings/country-pack/dz';
const U: Record<string, string> = {};
beforeAll(async () => {
  t = await setup(); U.ceo = await login('ceo@test.dz');
  const mk = async (n: string, perms: string[]) => {
    const id = await seedUser(t.db, t.boot, `${n}@test.dz`);
    const role = (await t.db.query(`insert into roles(company_id,code,name) values ($1,$2,$2) returning id`, [t.boot.companyId, `r_${n}`])).rows[0].id;
    for (const p of perms) await t.db.query('insert into role_permissions(role_id, permission_code) values ($1,$2)', [role, p]);
    await t.db.query('insert into user_roles(user_id, role_id, scope_type) values ($1,$2,$3)', [id, role, 'company']); U[n] = await login(`${n}@test.dz`);
  };
  await mk('settingsonly', ['settings.read', 'settings.manage']); await mk('reader', ['settings.read']); await mk('nobody', []);
});
afterAll(async () => { await t.app.close(); });

describe('the Algeria pack in the API', () => {
  it('shows each proposal with the current value, its sources and the check date; never says it was reviewed', async () => {
    const r = (await http().get(P).set('Authorization', `Bearer ${U.reader}`)).body;
    expect(r).toMatchObject({ country: 'DZ', checkedOn: '2026-12-31', reviewed: false });
    expect(r.items.find((i: any) => i.key === 'vat_standard')).toMatchObject({ setting: 'orders.tax_rate_percent', value: 19, current: 0 });
    expect((await http().get(P).set('Authorization', `Bearer ${U.nobody}`)).status).toBe(403);
  });
  it('applies only what was chosen, each item with its own permission; nothing is applied by just reading', async () => {
    const r = (await http().post(`${P}/apply`).set('Authorization', `Bearer ${U.settingsonly}`).send({ items: ['vat_standard', 'holidays_fixed', 'payroll_draft', 'snmg'], year: 2027, reason: 'Set up for Algeria' })).body;
    expect(r.results).toEqual([{ key: 'vat_standard', ok: true }, { key: 'holidays_fixed', ok: false, code: 'permission_denied' }, { key: 'payroll_draft', ok: false, code: 'permission_denied' }, { key: 'snmg', ok: false, code: 'pack_item_info_only' }]);
    const s = (await t.db.query(`select value from settings where key='orders.tax_rate_percent'`)).rows[0]; expect(s.value).toBe(19);
    const a = (await t.db.query(`select reason from audit_events where action='setting.changed' and entity_id='orders.tax_rate_percent'`)).rows[0]; expect(a.reason).toBe('Algeria pack (2026-12-31): Set up for Algeria');
    expect((await http().post(`${P}/apply`).set('Authorization', `Bearer ${U.reader}`).send({ items: ['vat_standard'], reason: 'trying it' })).body.results[0]).toMatchObject({ ok: false, code: 'permission_denied' });
    expect((await http().post(`${P}/apply`).set('Authorization', `Bearer ${U.ceo}`).send({ items: ['invented'], reason: 'unknown item' })).body.code).toBe('pack_item_invalid');
  });
  it('holidays: the five fixed dates of the year; running it again keeps them once', async () => {
    const one = (await http().post(`${P}/apply`).set('Authorization', `Bearer ${U.ceo}`).send({ items: ['holidays_fixed'], year: 2027, reason: 'Calendar 2027' })).body.results[0];
    expect(one.detail).toEqual({ year: 2027, added: ['2027-01-01', '2027-01-12', '2027-05-01', '2027-07-05', '2027-11-01'], kept: [] });
    const two = (await http().post(`${P}/apply`).set('Authorization', `Bearer ${U.ceo}`).send({ items: ['holidays_fixed'], year: 2027, reason: 'Calendar again' })).body.results[0];
    expect(two.detail.added).toEqual([]); expect(two.detail.kept).toHaveLength(5);
  });
  it('payroll: a DRAFT rule set whose stored rules give the same payslip; it is not active', async () => {
    const r = (await http().post(`${P}/apply`).set('Authorization', `Bearer ${U.ceo}`).send({ items: ['payroll_draft'], year: 2027, reason: 'Draft for the accountant' })).body.results[0];
    expect(r).toMatchObject({ ok: true, detail: { status: 'draft' } });
    const set = (await t.db.query('select status, effective_from::text as f, legal_note from payroll_rule_sets where id=$1', [r.detail.ruleSetId])).rows[0];
    expect(set).toMatchObject({ status: 'draft', f: '2027-01-01' }); expect(set.legal_note).toMatch(/non vérifiée/);
    const rows = (await t.db.query('select code, statutory, legal_reference, adjust from payroll_rules where rule_set_id=$1 order by seq', [r.detail.ruleSetId])).rows;
    expect(rows.map((x: any) => x.code)).toEqual(['cnas_salarie', 'irg', 'cnas_employeur']); expect(rows.every((x: any) => x.statutory && x.legal_reference.length > 3)).toBe(true);
    expect(adjustedBracketTax(dzd(45500), IRG_BRACKETS, rows[1].adjust)).toBe(dzd(4585));   // the adjustments survive the database round trip
    const stored = (await t.db.query('select * from payroll_rules where rule_set_id=$1 order by seq', [r.detail.ruleSetId])).rows.map(ruleFromRow);   // exactly what a payroll run reads
    const slip = applyRules(stored, { baseSalaryCents: dzd(50000), grossCents: dzd(50000) });
    expect(Object.fromEntries(slip.lines.map(l => [l.code, l.amountCents / 100]))).toEqual({ cnas_salarie: 4500, irg: 4585, cnas_employeur: 13000 });
    expect((await t.db.query(`select count(*)::int as n from payroll_rule_sets where status='active'`)).rows[0].n).toBe(0);
  });
});
