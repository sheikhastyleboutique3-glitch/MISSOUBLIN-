import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import { daysBetween } from '../pages/hr';
import { parseBrackets, ruleBody } from '../pages/payroll';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const posts = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method === 'POST' && c.path !== '/auth/refresh');
const btn = (scope: HTMLElement, name: string) => within(scope).queryByRole('button', { name });
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

const HR = ['hr.roster.read', 'hr.employees.read', 'hr.employees.manage', 'org.branches.read', 'org.departments.read'];
const employees = [
  { id: 'e1', employee_no: 'EMP-0001', full_name: 'Amina K.', status: 'onboarding', branch_id: 'b1', position: 'Operator', hire_date: '2026-01-05', user_id: 'u9', phone: '0555' },
  { id: 'e2', employee_no: 'EMP-0002', full_name: 'Yacine B.', status: 'active', branch_id: 'b2', position: 'Driver lead', hire_date: '2025-03-01', user_id: 'u8' },
  { id: 'e3', employee_no: 'EMP-0003', full_name: 'Old Timer', status: 'terminated', branch_id: 'b1', position: null, hire_date: '2020-01-01', user_id: null },
];
const hrRoutes = (extra: Record<string, any> = {}) => ({
  'GET /admin/hr/employees': () => ({ body: employees }), 'GET /branches': () => ({ body: [{ id: 'b1', name: 'Alger centre' }, { id: 'b2', name: 'Oran' }] }),
  'GET /departments': () => ({ body: [{ id: 'd1', name: 'Opérations' }] }), 'GET /admin/hr/positions': () => ({ body: [{ id: 'p1', title: 'Operator', department_id: null }] }), ...extra,
});

describe('pure helpers', () => {
  it('daysBetween lists every day across a month end, inclusive, and never more than the server accepts', () => {
    expect(daysBetween('2026-02-27', '2026-03-02')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
    expect(daysBetween('2026-03-05', '2026-03-01')).toEqual([]);
    expect(daysBetween('2026-01-01', '2026-12-31').length).toBe(63); // the server refuses more than 62, so it can say so in its own words
    expect(daysBetween('', '2026-01-01')).toEqual([]);
  });
  it('parseBrackets reads "limit rate" lines, treats a lone number as the open top band, and refuses anything else', () => {
    expect(parseBrackets('30000 0\n 120000  20 \n\n35')).toEqual([{ upTo: 30000, rate: 0 }, { upTo: 120000, rate: 20 }, { upTo: null, rate: 35 }]);
    expect(parseBrackets('10000,5 2,5')).toEqual([{ upTo: 10000.5, rate: 2.5 }]);
    expect(parseBrackets('30000 0 9')).toBeNull(); expect(parseBrackets('abc 1')).toBeNull(); expect(parseBrackets('-5 1')).toBeNull();
  });
  it('ruleBody sends numbers as numbers, splits subtract codes, and leaves out the value for a bracket table', () => {
    expect(ruleBody({ code: 'irg', label: 'IRG', kind: 'deduction', calc: 'brackets', value: '9', brackets: '100 0\n10', subtract: 'ss_employee, other', statutory: true, legalReference: '' }))
      .toEqual({ code: 'irg', label: 'IRG', kind: 'deduction', calc: 'brackets', brackets: [{ upTo: 100, rate: 0 }, { upTo: null, rate: 10 }], subtract: ['ss_employee', 'other'], statutory: true });
    expect(ruleBody({ code: 'ss', label: 'SS', kind: 'deduction', calc: 'percent', value: '9' })).toEqual({ code: 'ss', label: 'SS', kind: 'deduction', calc: 'percent', value: 9, statutory: false });
    expect(() => ruleBody({ code: 'x', label: 'xx', kind: 'deduction', calc: 'brackets', brackets: 'nonsense here' })).toThrow();
  });
});

describe('employees', () => {
  it('lists staff with branch names and translated statuses; actions follow the record state', async () => {
    fakeApi(base(HR, hrRoutes()));
    const { container } = mount('/employees');
    const r1 = await found(container, '[data-row="e1"]');
    await waitFor(() => expect(r1).toHaveTextContent('Alger centre'));
    expect(r1).toHaveTextContent(dz['emp.st.onboarding']);
    expect(btn(r1, dz['emp.activate'])).toBeInTheDocument(); expect(btn(r1, dz['emp.transfer'])).toBeNull();
    const r2 = container.querySelector('[data-row="e2"]') as HTMLElement;
    expect(btn(r2, dz['emp.activate'])).toBeNull(); expect(btn(r2, dz['emp.transfer'])).toBeInTheDocument();
    const r3 = container.querySelector('[data-row="e3"]') as HTMLElement;
    expect(btn(r3, dz['emp.terminate'])).toBeNull(); expect(btn(r3, dz['common.edit'])).toBeNull();
  });
  it('a roster-only reader sees names but no details, no forms and no actions', async () => {
    const api = fakeApi(base(['hr.roster.read'], hrRoutes({ 'GET /admin/hr/employees': () => ({ body: [{ id: 'e1', employee_no: 'EMP-0001', full_name: 'Amina K.', position: 'Operator', branch_id: 'b1' }] }) })));
    const { container } = mount('/employees');
    const r1 = await found(container, '[data-row="e1"]');
    expect(within(r1).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(dz['emp.create'])).toBeNull();
    expect(api.calls.some(c => c.path === '/branches')).toBe(false); // no permission, so not even asked
  });
  it('creating sends only the filled fields, with the picked branch', async () => {
    const api = fakeApi(base(HR, hrRoutes({ 'POST /admin/hr/employees': () => ({ status: 201, body: { id: 'e9' } }) })));
    const { container } = mount('/employees');
    await found(container, '[data-row="e1"]');
    const form = screen.getByRole('form', { name: dz['emp.create'] });
    await waitFor(() => expect(within(form).getByLabelText(dz['emp.branch'])).toBeInTheDocument());
    fill(form, dz['f.name'], '  Nadia S. '); fill(form, dz['emp.hire_date'], '2026-02-01'); fill(form, dz['emp.branch'], 'b2');
    fireEvent.submit(form);
    await waitFor(() => expect(api.calls.find(c => c.method === 'POST' && c.path === '/admin/hr/employees')?.body).toEqual({ fullName: 'Nadia S.', hireDate: '2026-02-01', branchId: 'b2' }));
  });
  it('terminating asks for an end date and a reason and says it waits for approval', async () => {
    const api = fakeApi(base(HR, hrRoutes({ 'POST /admin/hr/employees/e2/termination': () => ({ status: 201, body: { id: 'a1' } }) })));
    const { container } = mount('/employees');
    fireEvent.click(btn(await found(container, '[data-row="e2"]'), dz['emp.terminate'])!);
    const form = screen.getByRole('form', { name: dz['emp.terminate'] });
    fill(form, dz['emp.end_date'], '2026-06-30'); fill(form, dz['f.reason'], 'End of fixed-term contract');
    fireEvent.submit(form);
    await waitFor(() => expect(api.calls.find(c => c.path === '/admin/hr/employees/e2/termination')?.body).toEqual({ endDate: '2026-06-30', reason: 'End of fixed-term contract' }));
    expect(await screen.findByText(dz['emp.termination_requested'])).toBeInTheDocument();
  });
  it('the details panel masks identity for readers without the sensitive permission and opens salary data only on request', async () => {
    const api = fakeApi(base([...HR, 'hr.contracts.read', 'hr.contracts.manage'], hrRoutes({
      'GET /admin/hr/employees/e2': () => ({ body: { ...employees[1], national_id: '••••7654', bank_account: '••••6789', tasks: [{ id: 't1', kind: 'onboarding', title: 'Badge', done_at: null }] } }),
      'GET /admin/hr/employees/e2/events': () => ({ body: [{ kind: 'hired', created_at: '2025-03-01T08:00:00Z' }] }),
      'GET /admin/hr/employees/e2/contracts': () => ({ body: [{ id: 'c1', type: 'permanent', status: 'draft', start_date: '2025-03-01', base_salary: '60000.00', items: [] }] }),
      'POST /admin/hr/contracts/c1/submit': () => ({ body: { approvalId: 'a1' } }),
    })));
    const { container } = mount('/employees');
    fireEvent.click(btn(await found(container, '[data-row="e2"]'), dz['common.details'])!);
    expect(await screen.findByText('••••7654')).toBeInTheDocument(); expect(screen.getByText(dz['emp.masked'])).toBeInTheDocument();
    expect(screen.getByText(dz['ev.hired'], { exact: false })).toBeInTheDocument();
    expect(api.calls.some(c => c.path === '/admin/hr/employees/e2/contracts')).toBe(false); // salary data is not fetched (and logged) just by opening the record
    fireEvent.click(screen.getByRole('button', { name: dz['ctr.show'] }));
    const row = await found(container, '[data-contract="c1"]');
    fireEvent.click(btn(row, dz['ctr.submit'])!);
    await waitFor(() => expect(api.calls.some(c => c.method === 'POST' && c.path === '/admin/hr/contracts/c1/submit')).toBe(true));
  });
  it('a new contract carries its allowance lines as numbers and is sent for approval in the same step', async () => {
    const api = fakeApi(base([...HR, 'hr.contracts.manage'], hrRoutes({
      'GET /admin/hr/employees/e1': () => ({ body: { ...employees[0], tasks: [] } }), 'GET /admin/hr/employees/e1/events': () => ({ body: [] }),
      'POST /admin/hr/employees/e1/contracts': () => ({ status: 201, body: { id: 'c7' } }), 'POST /admin/hr/contracts/c7/submit': () => ({ body: { approvalId: 'a7' } }),
    })));
    const { container } = mount('/employees');
    fireEvent.click(btn(await found(container, '[data-row="e1"]'), dz['common.details'])!);
    const form = await screen.findByRole('form', { name: dz['ctr.new'] });
    expect(within(form).getByText(dz['ctr.no_legal_values'])).toBeInTheDocument();
    fill(form, dz['ctr.type'], 'fixed_term'); fill(form, dz['ctr.start'], '2026-01-05'); fill(form, dz['ctr.end'], '2026-12-31'); fill(form, dz['ctr.base'], '45000');
    fireEvent.click(within(form).getByRole('button', { name: dz['ctr.item_add'] }));
    fill(form, dz['ctr.item_code'], 'transport'); fill(form, dz['ctr.item_label'], 'Prime de transport'); fill(form, dz['ctr.item_amount'], '2500');
    fireEvent.submit(form);
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/hr/contracts/c7/submit')).toBe(true));
    expect(api.calls.find(c => c.path === '/admin/hr/employees/e1/contracts' && c.method === 'POST')?.body).toEqual({ type: 'fixed_term', startDate: '2026-01-05', endDate: '2026-12-31', baseSalary: 45000, items: [{ code: 'transport', label: 'Prime de transport', kind: 'earning', amount: 2500 }] });
    expect(await screen.findByText(dz['ctr.submitted'])).toBeInTheDocument();
  });
  it('scheduling a shift sends every day of the chosen range', async () => {
    const api = fakeApi(base([...HR, 'hr.attendance.read', 'hr.attendance.manage'], hrRoutes({ 'GET /admin/hr/shifts': () => ({ body: [{ id: 's1', name: 'Matin', start_time: '08:00:00', end_time: '16:00:00' }] }), 'POST /admin/hr/employees/e2/schedule': () => ({ status: 201, body: { assigned: 3 } }) })));
    const { container } = mount('/employees');
    const r2 = await found(container, '[data-row="e2"]');
    await waitFor(() => expect(btn(r2, dz['shf.assign'])).toBeInTheDocument());
    fireEvent.click(btn(r2, dz['shf.assign'])!);
    const form = screen.getByRole('form', { name: dz['shf.assign'] });
    fill(form, dz['shf.template'], 's1'); fill(form, dz['shf.from'], '2026-03-30'); fill(form, dz['shf.to'], '2026-04-01');
    fireEvent.submit(form);
    await waitFor(() => expect(api.calls.find(c => c.path === '/admin/hr/employees/e2/schedule')?.body).toEqual({ templateId: 's1', dates: ['2026-03-30', '2026-03-31', '2026-04-01'] }));
  });
});

describe('time and leave', () => {
  const pending = [{ id: 'l1', employee_id: 'e2', full_name: 'Yacine B.', type: 'Annual', start_date: '2026-07-01', end_date: '2026-07-10', days: '8', reason: null }];
  it('approving and refusing send the decision the server expects; tabs follow permissions', async () => {
    const api = fakeApi(base(['hr.leave.approve'], { 'GET /admin/hr/leave/pending': () => ({ body: pending }), 'POST /admin/hr/leave/requests/l1/decision': () => ({ body: {} }) }));
    const { container } = mount('/leave');
    const row = await found(container, '[data-row="l1"]');
    expect(screen.queryByRole('tab', { name: dz['lv.types'] })).toBeNull(); expect(screen.queryByRole('tab', { name: dz['shf.title'] })).toBeNull();
    fireEvent.click(btn(row, dz['lv.approve'])!);
    fireEvent.submit(screen.getByRole('form', { name: dz['lv.approve'] }));
    await waitFor(() => expect(posts(api)[0]?.body).toEqual({ approve: true, documentVerified: false }));
    fireEvent.click(btn(await found(container, '[data-row="l1"]'), dz['lv.reject'])!);
    const f = screen.getByRole('form', { name: dz['lv.reject'] }); fill(f, dz['lv.note'], ' Peak season ');
    fireEvent.submit(f);
    await waitFor(() => expect(posts(api)[1]?.body).toEqual({ approve: false, note: 'Peak season' }));
  });
  it('holidays are not pre-loaded and the year filter goes to the server', async () => {
    const api = fakeApi(base(['hr.leave.manage'], { 'GET /admin/hr/leave/types': () => ({ body: [] }), 'GET /admin/hr/holidays': () => ({ body: [] }) }));
    mount('/leave');
    fireEvent.click(await screen.findByRole('tab', { name: dz['hol.title'] }));
    expect(await screen.findByText(dz['hol.intro'])).toBeInTheDocument(); expect(screen.getByText(dz['hol.empty'])).toBeInTheDocument();
    const y = String(new Date().getUTCFullYear() + 1);
    fireEvent.change(screen.getByLabelText(dz['hol.year']), { target: { value: y } });
    await waitFor(() => expect(api.calls.some(c => c.path === `/admin/hr/holidays?year=${y}`)).toBe(true));
  });
});

describe('recruitment', () => {
  it('only offers the step each application can take, and hiring needs the decide permission', async () => {
    const apps = [{ id: 'a1', stage: 'applied', full_name: 'Cand One' }, { id: 'a2', stage: 'offer', full_name: 'Cand Two', avg_score: 4 }, { id: 'a3', stage: 'hired', full_name: 'Cand Three' }];
    const routes = (perms: string[]) => base(perms, { ...hrRoutes(), 'GET /admin/hr/vacancies': () => ({ body: [{ id: 'v1', title: 'Livreur', status: 'open', openings: 2, hired: 1 }] }), 'GET /admin/hr/vacancies/v1/applications': () => ({ body: apps }), 'GET /admin/hr/candidates': () => ({ body: [] }) });
    fakeApi(routes(['hr.recruitment.read', 'hr.recruitment.manage', 'hr.employees.read']));
    const { container, unmount } = mount('/recruitment');
    fireEvent.click(btn(await found(container, '[data-row="v1"]'), dz['common.details'])!);
    const a1 = await found(container, '[data-row="a1"]'); const a2 = container.querySelector('[data-row="a2"]') as HTMLElement;
    expect(btn(a1, dz['app.to_screening'])).toBeInTheDocument(); expect(btn(a1, dz['app.to_offer'])).toBeNull();
    expect(btn(a2, dz['app.hire'])).toBeNull(); // no decide permission
    expect(within(container.querySelector('[data-row="a3"]') as HTMLElement).queryAllByRole('button')).toHaveLength(0);
    unmount();
    fakeApi(routes(['hr.recruitment.read', 'hr.recruitment.decide']));
    const m2 = mount('/recruitment');
    fireEvent.click(btn(await found(m2.container, '[data-row="v1"]'), dz['common.details'])!);
    expect(btn(await found(m2.container, '[data-row="a2"]'), dz['app.hire'])).toBeInTheDocument();
    expect(btn(m2.container.querySelector('[data-row="a1"]') as HTMLElement, dz['app.hire'])).toBeNull(); // hiring comes only after an offer
    expect(btn(m2.container.querySelector('[data-row="a1"]') as HTMLElement, dz['app.reject'])).toBeInTheDocument();
  });
  it('interviewers to pick are active employees with an account', async () => {
    fakeApi(base(['hr.recruitment.read', 'hr.recruitment.manage', 'hr.employees.read'], { ...hrRoutes(), 'GET /admin/hr/vacancies': () => ({ body: [{ id: 'v1', title: 'Livreur', status: 'open', openings: 1, hired: 0 }] }), 'GET /admin/hr/vacancies/v1/applications': () => ({ body: [{ id: 'a1', stage: 'screening', full_name: 'Cand' }] }), 'GET /admin/hr/candidates': () => ({ body: [] }) }));
    const { container } = mount('/recruitment');
    fireEvent.click(btn(await found(container, '[data-row="v1"]'), dz['common.details'])!);
    fireEvent.click(btn(await found(container, '[data-row="a1"]'), dz['app.schedule'])!);
    const select = within(screen.getByRole('form', { name: dz['app.schedule'] })).getByLabelText(dz['app.interviewer']) as HTMLSelectElement;
    expect([...select.options].map(o => o.value)).toEqual(['', 'u8']); // Amina is still onboarding, Old Timer left and has no account
  });
  it('the account page lists my interviews and records a score as a number', async () => {
    const api = fakeApi(base([], { 'GET /admin/hr/interviews/mine': () => ({ body: [{ id: 'i1', scheduled_at: '2026-02-01T09:00:00Z', status: 'scheduled', full_name: 'Cand', title: 'Livreur' }] }), 'POST /admin/hr/interviews/i1/evaluation': () => ({ body: {} }) }));
    const { container } = mount('/account');
    fireEvent.click(btn(await found(container, '[data-interview="i1"]'), dz['itv.evaluate'])!);
    const f = screen.getByRole('form', { name: dz['itv.evaluate'] });
    fill(f, dz['itv.score'], '4'); fill(f, dz['itv.evaluation'], 'Clear and punctual');
    fireEvent.submit(f);
    await waitFor(() => expect(posts(api)[0]?.body).toEqual({ score: 4, evaluation: 'Clear and punctual' }));
  });
  it('the account page shows nothing about interviews when there are none', async () => {
    const api = fakeApi(base([], { 'GET /admin/hr/interviews/mine': () => ({ body: [] }) }));
    mount('/account');
    await screen.findByText(dz['account.roles'], { exact: false });
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/hr/interviews/mine')).toBe(true));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(dz['itv.title'])).toBeNull();
  });
});

describe('payroll', () => {
  const runs = [
    { id: 'r1', period_start: '2026-03-01', status: 'draft', total_gross: '0', total_deductions: '0', total_net: '0', total_employer_cost: '0', warnings: [] },
    { id: 'r2', period_start: '2026-02-01', status: 'calculated', attendance_verified_at: null, total_gross: '100000', total_deductions: '9000', total_net: '91000', total_employer_cost: '26000', warnings: [{ code: 'prorated_calendar_days', employeeId: 'e2' }] },
    { id: 'r3', period_start: '2026-01-01', status: 'calculated', attendance_verified_at: '2026-02-01T10:00:00Z', total_gross: '1', total_deductions: '0', total_net: '1', total_employer_cost: '0', warnings: [] },
    { id: 'r4', period_start: '2025-12-01', status: 'reviewed', total_gross: '1', total_deductions: '0', total_net: '1', total_employer_cost: '0', warnings: [] },
    { id: 'r5', period_start: '2025-11-01', status: 'approved', total_gross: '1', total_deductions: '0', total_net: '1', total_employer_cost: '0', warnings: [] },
  ];
  const rows = (c: HTMLElement) => Object.fromEntries(runs.map(r => [r.id, c.querySelector(`[data-row="${r.id}"]`) as HTMLElement]));
  const proute = (perms: string[], extra: Record<string, any> = {}) => base(perms, { 'GET /admin/payroll/runs': () => ({ body: runs }), 'GET /admin/hr/employees': () => ({ body: employees }), ...extra });

  it('each role sees only its own step, and only when the run is ready for it', async () => {
    fakeApi(proute(['payroll.read', 'payroll.prepare']));
    let m = mount('/payroll'); await found(m.container, '[data-row="r5"]'); let r = rows(m.container);
    expect(btn(r.r1, dz['prl.calculate'])).toBeInTheDocument(); expect(btn(r.r1, dz['prl.cancel'])).toBeInTheDocument();
    expect(btn(r.r2, dz['prl.verify'])).toBeInTheDocument(); expect(btn(r.r3, dz['prl.verify'])).toBeNull();
    expect(btn(r.r3, dz['prl.review'])).toBeNull(); expect(btn(r.r5, dz['prl.cancel'])).toBeNull(); expect(btn(r.r5, dz['prl.pay'])).toBeNull();
    m.unmount();
    fakeApi(proute(['payroll.read', 'payroll.review']));
    m = mount('/payroll'); await found(m.container, '[data-row="r5"]'); r = rows(m.container);
    expect(btn(r.r2, dz['prl.review'])).toBeNull(); expect(btn(r.r3, dz['prl.review'])).toBeInTheDocument(); expect(btn(r.r4, dz['prl.send_back'])).toBeInTheDocument(); expect(btn(r.r1, dz['prl.calculate'])).toBeNull();
    m.unmount();
    fakeApi(proute(['payroll.read', 'payroll.validate', 'payroll.pay']));
    m = mount('/payroll'); await found(m.container, '[data-row="r5"]'); r = rows(m.container);
    expect(btn(r.r4, dz['prl.validate'])).toBeInTheDocument(); expect(btn(r.r4, dz['prl.pay'])).toBeNull(); expect(btn(r.r5, dz['prl.pay'])).toBeInTheDocument(); expect(btn(r.r3, dz['prl.validate'])).toBeNull();
  });
  it('starting a month sends its first day; paying sends method, reference and date', async () => {
    const api = fakeApi(proute(['payroll.read', 'payroll.prepare', 'payroll.pay'], { 'POST /admin/payroll/runs': () => ({ status: 201, body: { id: 'r6' } }), 'POST /admin/payroll/runs/r5/pay': () => ({ body: {} }) }));
    const { container } = mount('/payroll');
    await found(container, '[data-row="r5"]');
    const f = screen.getByRole('form', { name: dz['prl.run_create'] }); fill(f, dz['prl.period'], '2026-04'); fireEvent.submit(f);
    await waitFor(() => expect(api.calls.find(c => c.path === '/admin/payroll/runs' && c.method === 'POST')?.body).toEqual({ periodStart: '2026-04-01' }));
    fireEvent.click(btn(await found(container, '[data-row="r5"]'), dz['prl.pay'])!);
    const p = screen.getByRole('form', { name: dz['prl.pay'] });
    fill(p, dz['prl.method'], 'bank_transfer'); fill(p, dz['prl.reference'], 'VIR-2025-11'); fill(p, dz['prl.paid_on'], '2025-12-02'); fireEvent.submit(p);
    await waitFor(() => expect(api.calls.find(c => c.path === '/admin/payroll/runs/r5/pay')?.body).toEqual({ method: 'bank_transfer', reference: 'VIR-2025-11', paidOn: '2025-12-02' }));
  });
  it('the run details translate warnings, name the employee, and open a payslip with translated lines', async () => {
    fakeApi(proute(['payroll.read'], {
      'GET /admin/payroll/runs/r2': () => ({ body: { ...runs[1], items: [{ id: 'i1', employee_id: 'e2', employee_no: 'EMP-0002', full_name: 'Yacine B.', base_salary: '60000', gross: '62500', deductions_total: '9000', net: '53500', employer_cost: '15000' }], events: [{ step: 'calculated', created_at: '2026-02-28T10:00:00Z' }] } }),
      'GET /admin/payroll/runs/r2/items/i1': () => ({ body: { lines: [{ seq: 1, code: 'base_salary', label: 'Base salary', kind: 'earning', amount: '60000' }, { seq: 2, code: 'transport', label: 'Prime de transport', kind: 'earning', amount: '2500' }] } }),
    }));
    const { container } = mount('/payroll');
    fireEvent.click(btn(await found(container, '[data-row="r2"]'), dz['common.details'])!);
    expect(await screen.findByText(`${dz['prl.warn.prorated_calendar_days']} · Yacine B.`)).toBeInTheDocument();
    expect(container.querySelector('.timeline')).toHaveTextContent(dz['prl.step.calculated']);
    fireEvent.click(btn(await found(container, '[data-item="i1"]'), dz['prl.payslip'])!);
    expect(await screen.findByText(dz['prl.line.base_salary'])).toBeInTheDocument(); expect(screen.getByText('Prime de transport')).toBeInTheDocument();
  });
  it('rule sets say plainly that no rates are built in; an unreadable bracket table is refused before anything is sent', async () => {
    const api = fakeApi(proute(['payroll.read', 'payroll.rules.manage'], { 'GET /admin/payroll/rule-sets': () => ({ body: [{ id: 'rs1', name: 'Barème 2026', effective_from: '2026-01-01', status: 'draft', rules: [] }] }) }));
    const { container } = mount('/payroll');
    fireEvent.click(await screen.findByRole('tab', { name: dz['rs.title'] }));
    expect(await screen.findByText(dz['rs.no_rates'])).toBeInTheDocument();
    fireEvent.click(btn(await found(container, '[data-row="rs1"]'), dz['rs.add_rule'])!);
    const f = screen.getByRole('form', { name: dz['rs.add_rule'] });
    fill(f, dz['rs.code'], 'irg'); fill(f, dz['rs.label'], 'IRG'); fill(f, dz['prl.kind'], 'deduction'); fill(f, dz['rs.calc'], 'brackets'); fill(f, dz['rs.brackets'], 'thirty thousand');
    fireEvent.submit(f);
    expect(await within(f).findByText(dz['error.brackets_unreadable'])).toBeInTheDocument();
    expect(posts(api)).toHaveLength(0);
  });
  it('an adjustment is requested for the chosen month', async () => {
    const api = fakeApi(proute(['payroll.read', 'payroll.prepare', 'hr.employees.read'], { 'GET /admin/payroll/adjustments': () => ({ body: [] }), 'POST /admin/payroll/adjustments': () => ({ status: 201, body: { id: 'j1' } }) }));
    mount('/payroll');
    fireEvent.click(await screen.findByRole('tab', { name: dz['adj.title'] }));
    fireEvent.change(await screen.findByLabelText(dz['prl.period']), { target: { value: '2026-05' } });
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/payroll/adjustments?period=2026-05-01')).toBe(true));
    const f = screen.getByRole('form', { name: dz['adj.create'] });
    await waitFor(() => expect((within(f).getByLabelText(dz['prl.employee']) as HTMLSelectElement).options.length).toBe(3)); // the employee who left is not offered
    fill(f, dz['prl.employee'], 'e2'); fill(f, dz['prl.kind'], 'bonus'); fill(f, dz['rs.label'], 'Prime de rendement'); fill(f, dz['prl.amount'], '5000');
    fireEvent.submit(f);
    await waitFor(() => expect(posts(api)[0]?.body).toEqual({ employeeId: 'e2', kind: 'bonus', label: 'Prime de rendement', amount: 5000, periodStart: '2026-05-01' }));
  });
});

describe('menu', () => {
  it('shows the people screens only to people who can use them', async () => {
    fakeApi(base(['payroll.read'], { 'GET /admin/payroll/runs': () => ({ body: [] }), 'GET /bi/dashboard': () => ({ body: {} }) }));
    mount('/payroll');
    const nav = await screen.findByRole('navigation');
    await waitFor(() => expect(within(nav).getByText(dz['nav.payroll'])).toBeInTheDocument());
    expect(within(nav).queryByText(dz['nav.employees'])).toBeNull(); expect(within(nav).queryByText(dz['nav.recruitment'])).toBeNull();
  });
});
