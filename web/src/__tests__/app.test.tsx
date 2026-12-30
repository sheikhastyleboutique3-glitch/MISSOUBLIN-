import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '../i18n';
import { AuthProvider } from '../auth';
import { AppRoutes } from '../App';
import { fakeApi, profile, tokens } from './fake-api';
import dz from '../i18n/dz.json';
import fr from '../i18n/fr.json';

const mount = (path = '/') => render(<I18nProvider><AuthProvider><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></AuthProvider></I18nProvider>);
/** Start already signed in: a stored refresh token is traded for a session, exactly as after a page reload. */
const signedIn = () => sessionStorage.setItem('msb.refresh', '1');
const base = (perms: string[], extra: Record<string, any> = {}) => ({ 'POST /auth/refresh': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile(perms) }), 'POST /auth/logout': () => ({ status: 204 }), ...extra });

const DASH = { period: { from: '2026-01-01', to: '2026-01-30', timezone: 'Africa/Algiers' }, generatedAt: '2026-01-30T10:00:00Z', sections: [
  { key: 'commerce', title: 'Orders', metrics: [
    { key: 'gmv_completed', label: 'Value of completed orders', value: '2200.00', unit: 'DZD', definition: 'Sum of the total paid.' },
    { key: 'average_order_value', label: 'Average completed order', value: null, unit: 'DZD', definition: 'Value divided by number.' },
    { key: 'cancellation_rate', label: 'Cancelled or rejected share', value: 25, unit: 'percent', definition: 'Cancelled over placed.' },
    { key: 'brand_new_metric', label: 'Something new from the server', value: 3, unit: 'count', definition: 'New.' }], lists: { top_merchants: [{ id: 'm1', name: 'Pizzeria Atlas', orders: 2, gmv: '2200.00' }] } }] };

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

describe('signing in', () => {
  it('shows the server\'s own (translated) message when the password is wrong, and sends the screen language', async () => {
    const api = fakeApi({ 'POST /auth/login': () => ({ status: 401, body: { code: 'invalid_credentials', message: 'المعلومات ماشي صحيحة.' } }) });
    mount('/login');
    fireEvent.change(screen.getByLabelText(dz['login.identifier']), { target: { value: 'boss@co.dz' } });
    fireEvent.change(screen.getByLabelText(dz['login.password']), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: dz['login.submit'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent('المعلومات ماشي صحيحة.');
    expect(api.calls[0]).toMatchObject({ method: 'POST', path: '/auth/login', body: { identifier: 'boss@co.dz', password: 'nope' } });
    expect(api.calls[0].headers['accept-language']).toBe('dz');
  });
  it('asks for the second factor when the server requires it, then opens the panel', async () => {
    const api = fakeApi({ ...base(['bi.read']), 'POST /auth/login': () => ({ body: { mfaRequired: true, mfaToken: 'mfa-tok' } }), 'POST /auth/mfa': () => ({ body: tokens }), 'GET /admin/bi/dashboard': () => ({ body: DASH }) });
    mount('/login');
    fireEvent.change(screen.getByLabelText(dz['login.identifier']), { target: { value: 'boss@co.dz' } });
    fireEvent.change(screen.getByLabelText(dz['login.password']), { target: { value: 'right-password' } });
    fireEvent.click(screen.getByRole('button', { name: dz['login.submit'] }));
    fireEvent.change(await screen.findByLabelText(dz['login.mfa_code']), { target: { value: ' 123456 ' } });
    fireEvent.click(screen.getByRole('button', { name: dz['login.verify'] }));
    expect(await screen.findByRole('heading', { name: dz['dash.title'] })).toBeInTheDocument();
    expect(api.calls.find(c => c.path === '/auth/mfa')!.body).toEqual({ mfaToken: 'mfa-tok', code: '123456' });
    expect(api.calls.find(c => c.path === '/admin/bi/dashboard')!.headers.authorization).toBe('Bearer acc-1');
    expect(sessionStorage.getItem('msb.refresh')).toBe('1');                         // a marker only: the token is in an httpOnly cookie
    expect(api.calls.find(c => c.path === '/auth/mfa')!.headers['x-app']).toBe('backoffice');
  });
  it('refuses customer accounts: this panel is for staff', async () => {
    fakeApi({ 'POST /auth/login': () => ({ body: tokens }), 'GET /me/profile': () => ({ body: profile([], { type: 'customer' }) }) });
    mount('/login');
    fireEvent.change(screen.getByLabelText(dz['login.identifier']), { target: { value: '0550000001' } });
    fireEvent.change(screen.getByLabelText(dz['login.password']), { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: dz['login.submit'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent(dz['error.staff_only']);
    expect(sessionStorage.getItem('msb.refresh')).toBe(null);
  });
  it('signing out tells the server and forgets the session', async () => {
    const api = fakeApi({ ...base(['approvals.read']), 'GET /approvals/pending': () => ({ body: [] }) });
    signedIn(); mount('/approvals');
    fireEvent.click(await screen.findByRole('button', { name: dz['common.logout'] }));
    await waitFor(() => expect(screen.getByRole('button', { name: dz['login.submit'] })).toBeInTheDocument());
    const out = api.calls.find(c => c.path === '/auth/logout')!; expect(out.body).toEqual({}); expect(out.headers['x-app']).toBe('backoffice');   // the server revokes the cookie's sign-in
    expect(sessionStorage.getItem('msb.refresh')).toBe(null);
  });
});

describe('menu and access', () => {
  it('shows only the screens the account has a permission for, and sends people without the dashboard to their account', async () => {
    fakeApi(base(['approvals.read']));
    signedIn(); mount('/');
    expect(await screen.findByRole('heading', { name: dz['account.title'] })).toBeInTheDocument();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText(dz['nav.approvals'])).toBeInTheDocument(); expect(within(nav).getByText(dz['nav.account'])).toBeInTheDocument();
    expect(within(nav).queryByText(dz['nav.dashboard'])).toBeNull(); expect(within(nav).queryByText(dz['nav.settings'])).toBeNull();
  });
  it('typing the address of a hidden screen shows "not available" instead of the screen', async () => {
    const api = fakeApi(base(['approvals.read']));
    signedIn(); mount('/settings');
    expect(await screen.findByText(dz['common.forbidden'])).toBeInTheDocument();
    expect(api.calls.some(c => c.path === '/settings')).toBe(false);
  });
  it('when the server requires two-step verification, the error links to the set-up screen', async () => {
    fakeApi(base(['bi.read'], { 'GET /admin/bi/dashboard': () => ({ status: 403, body: { code: 'mfa_enrollment_required', message: 'التحقق بخطوتين مطلوب.' } }) }));
    signedIn(); mount('/');
    expect(await screen.findByRole('alert')).toHaveTextContent('التحقق بخطوتين مطلوب.');
    expect(screen.getByRole('link', { name: dz['account.mfa.go'] })).toHaveAttribute('href', '/account');
  });
  it('an expired access token is renewed once with the refresh token and the request is retried', async () => {
    let n = 0;
    const api = fakeApi(base(['approvals.read'], { 'GET /approvals/pending': () => (++n === 1 ? { status: 401, body: { code: 'invalid_token' } } : { body: [] }) }));
    signedIn(); mount('/approvals');
    expect(await screen.findByText(dz['appr.empty'])).toBeInTheDocument();
    expect(api.calls.filter(c => c.path === '/auth/refresh').length).toBe(2);   // once at start-up, once after the 401
  });
});

describe('language', () => {
  it('switching to French turns the page left-to-right, translates the menu and saves the preference', async () => {
    const api = fakeApi(base(['approvals.read'], { 'GET /approvals/pending': () => ({ body: [] }), 'PATCH /me/language': () => ({ body: {} }) }));
    signedIn(); mount('/approvals');
    expect(await screen.findByText(dz['appr.empty'])).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
    fireEvent.change(screen.getByLabelText(dz['common.language']), { target: { value: 'fr' } });
    expect(await within(screen.getByRole('navigation')).findByText(fr['nav.approvals'])).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('ltr'); expect(document.documentElement.lang).toBe('fr');
    await waitFor(() => expect(api.calls.find(c => c.path === '/me/language')?.body).toEqual({ language: 'fr' }));
  });
});

describe('dashboard', () => {
  it('formats money and rates, shows "cannot be measured" for null (never 0), translates labels and keeps unknown metrics with the server label', async () => {
    fakeApi(base(['bi.read'], { 'GET /admin/bi/dashboard': () => ({ body: DASH }) }));
    signedIn(); const { container } = mount('/');
    expect(await screen.findByRole('heading', { name: dz['bi.s.commerce'] })).toBeInTheDocument();
    const card = (k: string) => container.querySelector(`[data-key="${k}"]`)!;
    expect(card('gmv_completed')).toHaveTextContent(dz['bi.m.gmv_completed']); expect(card('gmv_completed')).toHaveTextContent(new Intl.NumberFormat('ar-DZ-u-nu-latn', { minimumFractionDigits: 2 }).format(2200)); expect(card('gmv_completed')).toHaveTextContent(dz['unit.dzd']);
    expect(card('average_order_value')).toHaveTextContent(dz['bi.unmeasurable']); expect(card('average_order_value').textContent).not.toMatch(/0[.,]00/);
    expect(card('cancellation_rate')).toHaveTextContent('25%');
    expect(card('brand_new_metric')).toHaveTextContent('Something new from the server');
    expect(card('gmv_completed')).toHaveTextContent(dz['bi.d.gmv_completed']); expect(card('gmv_completed')).not.toHaveTextContent('Sum of the total paid.');   // definitions in the reader's language
    expect(card('brand_new_metric')).toHaveTextContent('New.');                                   // a metric the screen does not know yet keeps the server's English
    expect(card('gmv_completed')).not.toHaveTextContent('Sum of the total paid.');
    expect(screen.getByText('Pizzeria Atlas')).toBeInTheDocument();
  });
  it('shows the period just before, and the change exactly as the server computed it; pictures of now show none', async () => {
    const D = { ...DASH, period: { ...DASH.period, previous: { from: '2025-12-02', to: '2025-12-31' } }, sections: [{ ...DASH.sections[0], metrics: [
      { ...DASH.sections[0].metrics[0], previous: '1760.00', change: { kind: 'percent', value: 25 } },
      { ...DASH.sections[0].metrics[2], previous: 40, change: { kind: 'points', value: -15 } },
      { key: 'orders_placed', label: 'Orders placed', value: 3, unit: 'count', definition: 'Orders.', previous: 0, change: null },
      { key: 'tickets_open_now', label: 'Open now', value: 2, unit: 'count', definition: 'Now.' }] }] };
    fakeApi(base(['bi.read'], { 'GET /admin/bi/dashboard': () => ({ body: D }) }));
    signedIn(); const { container } = mount('/');
    await screen.findByRole('heading', { name: dz['bi.s.commerce'] });
    const card = (k: string) => container.querySelector(`[data-key="${k}"]`)!;
    expect(container.querySelector('[data-previous]')).toHaveTextContent('2025-12-02'); expect(container.querySelector('[data-previous]')).toHaveTextContent('2025-12-31');
    expect(card('gmv_completed').querySelector('[data-change="percent"]')).toHaveTextContent(/▲ \u200e?\+25/);   // a direction mark keeps the sign on the left in Arabic
    expect(card('gmv_completed').querySelector('[data-compare]')).toHaveTextContent(new Intl.NumberFormat('ar-DZ-u-nu-latn', { minimumFractionDigits: 2 }).format(1760));
    expect(card('cancellation_rate').querySelector('[data-change="points"]')).toHaveTextContent(new RegExp(`▼ \u200e?-15 ${dz['dash.change_pts'].replace('{v} ', '')}`));
    expect(card('orders_placed').querySelector('[data-change="none"]')).toHaveTextContent(dz['dash.change_none']);   // from 0: no percentage is invented
    expect(card('tickets_open_now').querySelector('[data-compare]')).toBeNull();
  });
  it('asks the server for the chosen period', async () => {
    const api = fakeApi(base(['bi.read'], { 'GET /admin/bi/dashboard': () => ({ body: DASH }) }));
    signedIn(); mount('/');
    await screen.findByRole('heading', { name: dz['bi.s.commerce'] });
    fireEvent.change(screen.getByLabelText(dz['dash.from']), { target: { value: '2026-01-01' } });
    fireEvent.change(screen.getByLabelText(dz['dash.to']), { target: { value: '2026-01-15' } });
    fireEvent.click(screen.getByRole('button', { name: dz['dash.apply'] }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/admin/bi/dashboard?from=2026-01-01&to=2026-01-15')).toBe(true));
  });
});

describe('approvals', () => {
  const pending = [
    { id: 'r1', type: 'refund', amount: '1500.00', reason: 'Item broken', requested_by: 'u2', requested_by_name: 'Karim', created_at: '2026-01-10T09:00:00Z', next_level: 1, next_permission: 'support.refund.approve' },
    { id: 'r2', type: 'purchase_request', amount: '90000.00', reason: 'Rice', requested_by: 'u1', requested_by_name: 'Samira B.', created_at: '2026-01-10T09:00:00Z', next_level: 1, next_permission: 'procurement.pr.approve' },
    { id: 'r3', type: 'brand_new_type', amount: null, reason: null, requested_by: 'u3', requested_by_name: 'Nadia', created_at: '2026-01-10T09:00:00Z', next_level: 2, next_permission: 'approvals.approve.l2' },
  ];
  it('offers a decision only where the account may decide; never on its own request', async () => {
    fakeApi(base(['approvals.read', 'support.refund.approve', 'procurement.pr.approve'], { 'GET /approvals/pending': () => ({ body: pending }) }));
    signedIn(); const { container } = mount('/approvals');
    await screen.findByText('Item broken');
    const row = (id: string) => container.querySelector(`[data-id="${id}"]`) as HTMLElement;
    expect(within(row('r1')).getByRole('button', { name: dz['appr.approve'] })).toBeInTheDocument();
    expect(within(row('r2')).queryByRole('button', { name: dz['appr.approve'] })).toBeNull(); expect(row('r2')).toHaveTextContent(dz['appr.own']);
    expect(within(row('r3')).queryByRole('button', { name: dz['appr.approve'] })).toBeNull(); expect(row('r3')).toHaveTextContent(dz['appr.not_yours']);
    expect(row('r1')).toHaveTextContent(dz['appr.type.refund']); expect(row('r3')).toHaveTextContent('brand_new_type');
  });
  it('sends the decision with the comment, and shows the server\'s refusal on that request', async () => {
    let list = pending.slice(0, 1);
    const api = fakeApi(base(['approvals.read', 'support.refund.approve'], {
      'GET /approvals/pending': () => ({ body: list }),
      'POST /approvals/r1/decision': (b: any) => (b.decision === 'rejected' ? { status: 403, body: { code: 'separation_of_duties', message: 'ما تقدرش تقرر في هاد الطلب.' } } : (list = [], { body: { id: 'r1', status: 'approved' } })),
    }));
    signedIn(); mount('/approvals');
    await screen.findByText('Item broken');
    fireEvent.change(screen.getByLabelText(dz['appr.comment']), { target: { value: 'checked photos' } });
    fireEvent.click(screen.getByRole('button', { name: dz['appr.reject'] }));
    expect(await screen.findByText('ما تقدرش تقرر في هاد الطلب.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: dz['appr.approve'] }));
    expect(await screen.findByText(dz['appr.approved'])).toBeInTheDocument();
    expect(api.calls.filter(c => c.path === '/approvals/r1/decision').map(c => c.body)).toEqual([{ decision: 'rejected', comment: 'checked photos' }, { decision: 'approved', comment: 'checked photos' }]);
    expect(await screen.findByText(dz['appr.empty'])).toBeInTheDocument();
  });
});

describe('settings', () => {
  const values = { 'orders.tax_rate_percent': 0, 'security.mfa_required_for_admins': false, 'hr.weekend_days': [5, 6], 'company.timezone': 'Africa/Algiers' };
  it('is read-only without the manage permission', async () => {
    fakeApi(base(['settings.read'], { 'GET /settings': () => ({ body: values }) }));
    signedIn(); mount('/settings');
    expect(await screen.findByText(dz['set.read_only'])).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: dz['common.edit'] })).toBeNull();
    expect(screen.getByText(dz['set.orders.tax_rate_percent'])).toBeInTheDocument();
  });
  it('sends the value with its real type and the reason, and shows the server\'s validation message', async () => {
    const api = fakeApi(base(['settings.read', 'settings.manage'], {
      'GET /settings': () => ({ body: values }),
      'PATCH /settings/orders.tax_rate_percent': (b: any) => (b.value > 100 ? { status: 400, body: { code: 'invalid_setting_value', message: 'القيمة ماشي صالحة.' } } : { body: {} }),
      'PATCH /settings/hr.weekend_days': () => ({ body: {} }),
      'PATCH /settings/security.mfa_required_for_admins': () => ({ body: {} }),
    }));
    signedIn(); const { container } = mount('/settings');
    await screen.findByText(dz['set.orders.tax_rate_percent']);
    const edit = (k: string) => fireEvent.click(within(container.querySelector(`[data-key="${k}"]`) as HTMLElement).getByRole('button', { name: dz['common.edit'] }));
    edit('orders.tax_rate_percent');
    fireEvent.change(screen.getByLabelText(dz['set.new_value']), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText(dz['set.reason']), { target: { value: 'test' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    expect(await screen.findByText('القيمة ماشي صالحة.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(dz['set.new_value']), { target: { value: '19' } });
    fireEvent.change(screen.getByLabelText(dz['set.reason']), { target: { value: 'Rate confirmed by the accountant' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    await screen.findByText(dz['set.saved'].replace('{key}', dz['set.orders.tax_rate_percent']));
    edit('hr.weekend_days');
    fireEvent.change(screen.getByLabelText(dz['set.new_value']), { target: { value: '[5, 6' } });
    fireEvent.change(screen.getByLabelText(dz['set.reason']), { target: { value: 'fix' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    expect(await screen.findByText(dz['set.bad_json'])).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(dz['set.new_value']), { target: { value: '[6]' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/settings/hr.weekend_days')).toBe(true));
    edit('security.mfa_required_for_admins');
    fireEvent.change(screen.getByLabelText(dz['set.new_value']), { target: { value: 'true' } });
    fireEvent.change(screen.getByLabelText(dz['set.reason']), { target: { value: 'Policy from management' } });
    fireEvent.click(screen.getByRole('button', { name: dz['common.save'] }));
    await waitFor(() => expect(api.calls.some(c => c.path === '/settings/security.mfa_required_for_admins')).toBe(true));
    const sent = api.calls.filter(c => c.method === 'PATCH').map(c => [c.path, c.body]);
    expect(sent).toEqual([
      ['/settings/orders.tax_rate_percent', { value: 150, reason: 'test' }],
      ['/settings/orders.tax_rate_percent', { value: 19, reason: 'Rate confirmed by the accountant' }],
      ['/settings/hr.weekend_days', { value: [6], reason: 'fix' }],
      ['/settings/security.mfa_required_for_admins', { value: true, reason: 'Policy from management' }],
    ]);
  });
});

describe('my account', () => {
  it('sets up two-step verification and shows the recovery codes once', async () => {
    const api = fakeApi(base([], { 'POST /me/mfa/setup': () => ({ body: { secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/x' } }), 'POST /me/mfa/enable': () => ({ body: { recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'] } }) }));
    signedIn(); mount('/account');
    fireEvent.click(await screen.findByRole('button', { name: dz['account.mfa.start'] }));
    expect(await screen.findByText('JBSWY3DPEHPK3PXP')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(dz['account.mfa.step2']), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: dz['account.mfa.enable'] }));
    expect(await screen.findByText('aaaa-bbbb')).toBeInTheDocument();
    expect(api.calls.find(c => c.path === '/me/mfa/enable')!.body).toEqual({ code: '654321' });
  });
  it('checks the two new passwords match before asking the server', async () => {
    const api = fakeApi(base([], { 'POST /me/password': () => ({ body: { ok: true } }) }));
    signedIn(); mount('/account');
    fireEvent.change(await screen.findByLabelText(dz['account.pw.current']), { target: { value: 'old-password-123' } });
    fireEvent.change(screen.getByLabelText(dz['account.pw.new']), { target: { value: 'brand-new-password-1' } });
    fireEvent.change(screen.getByLabelText(dz['account.pw.again']), { target: { value: 'brand-new-password-2' } });
    fireEvent.click(screen.getByRole('button', { name: dz['account.pw.submit'] }));
    expect(await screen.findByText(dz['account.pw.mismatch'])).toBeInTheDocument();
    expect(api.calls.some(c => c.path === '/me/password')).toBe(false);
    fireEvent.change(screen.getByLabelText(dz['account.pw.again']), { target: { value: 'brand-new-password-1' } });
    fireEvent.click(screen.getByRole('button', { name: dz['account.pw.submit'] }));
    expect(await screen.findByText(dz['account.pw.done'])).toBeInTheDocument();
    expect(api.calls.find(c => c.path === '/me/password')!.body).toEqual({ currentPassword: 'old-password-123', newPassword: 'brand-new-password-1' });
  });
});
