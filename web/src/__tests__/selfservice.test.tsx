import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';

const mount = (path: string) => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
const me = { id: 'e1', employee_no: 'EMP-0001', status: 'active', hire_date: '2026-01-05', national_id: '••••7654' };
const base = (extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile([]) }), 'GET /me/hr/profile': () => ({ body: me }), ...extra });
const found = (c: HTMLElement, sel: string) => waitFor(() => { const el = c.querySelector(sel) as HTMLElement; if (!el) throw new Error(`no ${sel} yet`); return el; });
const fill = (scope: HTMLElement, label: string, value: string) => fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const sent = (api: { calls: { method: string; path: string; body: any }[] }) => api.calls.filter(c => c.method !== 'GET' && c.path !== '/auth/refresh');
const tab = async (name: string) => fireEvent.click(await screen.findByRole('tab', { name }));
beforeEach(() => { sessionStorage.setItem('msb.refresh', 'ref-0'); });

describe('my work', () => {
  it('everyone has the menu entry; an account without an employee record is told to ask HR', async () => {
    fakeApi(base({ 'GET /me/hr/profile': () => ({ status: 403, body: { code: 'no_employee_profile', message: 'x' } }) }));
    mount('/me/work');
    expect(within(await screen.findByRole('navigation')).getByText(dz['nav.my_work'])).toBeInTheDocument();
    expect(await screen.findByText(dz['me.no_profile'])).toBeInTheDocument();
  });
  it('shows Clock in when nothing is open, Clock out with the start time when a record is open, and reports lateness from the server', async () => {
    let records: any[] = [];
    const api = fakeApi(base({ 'GET /me/hr/attendance': () => ({ body: records }), 'POST /me/hr/clock-in': () => { records = [{ id: 'r1', work_date: '2026-03-02', clock_in: '2026-03-02T07:12:00Z', clock_out: null, late_minutes: 12 }]; return { status: 201, body: { id: 'r1', late_minutes: 12 } }; } }));
    mount('/me/work');
    fireEvent.click(await screen.findByRole('button', { name: dz['me.clock_in'] }));
    expect(await screen.findByText(dz['me.clocked_in_late'].replace('{n}', '12'))).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: dz['me.clock_out'] })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: dz['me.clock_in'] })).toBeNull();
    expect(sent(api)).toEqual([expect.objectContaining({ method: 'POST', path: '/me/hr/clock-in' })]); // no time is sent: the server decides
  });
  it('a correction from a row is prefilled with that record and sends its id', async () => {
    const api = fakeApi(base({ 'GET /me/hr/attendance': () => ({ body: [{ id: 'r1', work_date: '2026-03-02', clock_in: '2026-03-02T07:00:00Z', clock_out: '2026-03-02T15:00:00Z', late_minutes: 0, worked_minutes: 480, overtime_minutes: 0 }] }), 'POST /me/hr/attendance/corrections': () => ({ status: 201, body: {} }) }));
    const { container } = mount('/me/work');
    expect(await screen.findByRole('button', { name: dz['me.clock_in'] })).toBeInTheDocument(); // the only record is closed
    fireEvent.click(within(await found(container, '[data-record="r1"]')).getByRole('button', { name: dz['me.fix'] }));
    const f = await screen.findByRole('form', { name: dz['att.correct'] });
    expect((within(f).getByLabelText(dz['att.day']) as HTMLInputElement).value).toBe('2026-03-02');
    expect((within(f).getByLabelText(dz['att.in']) as HTMLInputElement).value).not.toBe('');
    fill(f, dz['f.reason'], 'Badge oublié le matin'); fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toMatchObject({ recordId: 'r1', workDate: '2026-03-02', reason: 'Badge oublié le matin', clockIn: '2026-03-02T07:00:00.000Z', clockOut: '2026-03-02T15:00:00.000Z' }));
  });
  it('leave: balances as the server counts them, a request without an empty reason, and cancel only while pending or approved', async () => {
    const api = fakeApi(base({ 'GET /me/hr/attendance': () => ({ body: [] }),
      'GET /me/hr/leave/balances': () => ({ body: [{ id: 'l1', code: 'annual', name: 'Annuel', balance: 20, pending: 5, available: 15 }] }), 'GET /me/hr/leave/types': () => ({ body: [{ id: 'l1', name: 'Annuel' }] }),
      'GET /me/hr/leave/requests': () => ({ body: [{ id: 'q1', type: 'Annuel', start_date: '2026-07-01', end_date: '2026-07-05', days: '5', status: 'pending' }, { id: 'q2', type: 'Annuel', start_date: '2026-01-01', end_date: '2026-01-02', days: '2', status: 'rejected', decision_note: 'Inventaire' }] }),
      'POST /me/hr/leave/requests': () => ({ status: 201, body: {} }), 'POST /me/hr/leave/requests/q1/cancel': () => ({ body: {} }) }));
    const { container } = mount('/me/work'); await tab(dz['me.tab_leave']);
    expect(await found(container, '[data-balance="annual"]')).toHaveTextContent('15');
    const q2 = await found(container, '[data-request="q2"]'); expect(q2).toHaveTextContent('Inventaire'); expect(within(q2).queryByRole('button')).toBeNull();
    const f = screen.getByRole('form', { name: dz['me.request_leave'] });
    fill(f, dz['lv.type'], 'l1'); fill(f, dz['lv.from'], '2026-08-02'); fill(f, dz['lv.to'], '2026-08-06'); fill(f, dz['f.reason'], '   ');
    fireEvent.submit(f);
    await waitFor(() => expect(sent(api)[0]?.body).toEqual({ leaveTypeId: 'l1', startDate: '2026-08-02', endDate: '2026-08-06' }));
    fireEvent.click(within(container.querySelector('[data-request="q1"]') as HTMLElement).getByRole('button', { name: dz['me.cancel_leave'] }));
    await waitFor(() => expect(sent(api)[1]?.path).toBe('/me/hr/leave/requests/q1/cancel'));
  });
  it('a payslip shows translated lines, deductions with a minus, and the totals the server computed', async () => {
    fakeApi(base({ 'GET /me/hr/attendance': () => ({ body: [] }), 'GET /me/hr/payslips': () => ({ body: [{ id: 's1', payslip_no: 'PS-202603-EMP-0001', period_start: '2026-03-01', net: '53500' }] }),
      'GET /me/hr/payslips/s1': () => ({ body: { payslip_no: 'PS-202603-EMP-0001', company: 'MISSOUBLIN', full_name: 'Amina K.', employee_no: 'EMP-0001', gross: '62500', deductions_total: '9000', net: '53500', period_start: '2026-03-01', period_end: '2026-03-31', paid_at: '2026-04-02', payment_method: 'bank_transfer',
        lines: [{ code: 'base_salary', label: 'Base salary', kind: 'earning', amount: '60000' }, { code: 'ss_employee', label: 'Cotisation salariale', kind: 'deduction', amount: '9000' }] } }) }));
    const { container } = mount('/me/work'); await tab(dz['me.tab_payslips']);
    fireEvent.click(within(await found(container, '[data-slip="s1"]')).getByRole('button', { name: dz['prl.payslip'] }));
    const slip = await found(container, '[data-payslip="s1"]');
    await waitFor(() => expect(slip).toHaveTextContent(dz['prl.line.base_salary']));
    expect(slip).toHaveTextContent('Cotisation salariale'); expect(slip).toHaveTextContent('−'); expect(slip).toHaveTextContent(dz['prl.method.bank_transfer']);
  });
  it('no payslip yet is said in words', async () => {
    fakeApi(base({ 'GET /me/hr/attendance': () => ({ body: [] }), 'GET /me/hr/payslips': () => ({ body: [] }) }));
    mount('/me/work'); await tab(dz['me.tab_payslips']);
    expect(await screen.findByText(dz['me.no_payslips'])).toBeInTheDocument();
  });
});
