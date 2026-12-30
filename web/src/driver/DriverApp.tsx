import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom';
import { api, configureSession } from '../api';
import { I18nProvider, LANGUAGES, Lang, useI18n } from '../i18n';
import { ErrorBox, Field, Loading, Notice } from '../components/ui';
import { enumOf, opts, useFormat } from '../components/Resource';
import { ForgotPassword } from '../components/PasswordReset';
import { PartyAuthProvider, useParty } from '../shop/shopAuth';
import { HelpScreen, useMoney, useWhen } from '../shop/ShopApp';
import { Files } from '../components/Files';
import { SoundSwitch, useArrivalAlert } from '../components/ArrivalAlert';
import { OfflineNotice } from '../components/Offline';
import { PushSwitch } from '../components/PushSwitch';

const ASG_ST = ['assigned', 'accepted', 'picked_up', 'delivered', 'failed', 'cancelled', 'declined'];
const PARTY_ST = ['pending', 'approved', 'suspended', 'rejected'];
const VEHICLES = ['bicycle', 'motorcycle', 'car', 'van'];
const SETTLE_ST = ['draft', 'pending_approval', 'approved', 'paid', 'cancelled'];
const POLL_MS = 30_000;

/** The device position, if the driver allows it. Never required: the server accepts every step without it. */
export function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise(resolve => {
    if (!('geolocation' in navigator)) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve(null), { timeout: 5000, maximumAge: 60_000 });
  });
}

function Shell() {
  const { t, lang, setLang } = useI18n(); const { profile, logout } = useParty();
  const change = async (l: Lang) => { setLang(l); if (profile) { try { await api('PATCH', '/me/language', { language: l }); } catch { /* the screen already changed */ } } };
  const tabs: [string, string, string][] = [['/', 'drv2.nav.work', '🛵'], ['/history', 'drv2.nav.history', '🗂'], ['/money', 'drv2.nav.money', '💰'], ['/documents', 'drv2.nav.docs', '📄'], ['/help', 'shop.nav.help', '💬']];
  return <div className="app-shell">
    <header className="app-top"><Link to="/" className="brand-mini"><img src="/favicon.svg" alt="" width="28" height="28" /><strong>MISSOUBLIN</strong><small>{t('drv2.app')}</small></Link>
      <div className="row"><select aria-label={t('common.language')} value={lang} onChange={e => change(e.target.value as Lang)}>{LANGUAGES.map(l => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}</select>{profile && <button className="btn btn-small btn-ghost" onClick={() => logout()}>{t('common.logout')}</button>}</div></header><OfflineNotice />
    <main className="app-main"><Outlet /></main>
    {profile && <nav className="app-tabs" aria-label={t('nav.label')}>{tabs.map(([to, k, i]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'tab-link active' : 'tab-link')}><span aria-hidden="true">{i}</span>{t(k)}</NavLink>)}</nav>}
  </div>;
}
function Signed({ children }: { children: ReactNode }) {
  const { profile, ready } = useParty();
  if (!ready) return <Loading />; if (!profile) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function LoginScreen() {
  const { t } = useI18n(); const { login, profile } = useParty(); const nav = useNavigate();
  const [id, setId] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (profile) return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); setBusy(true); try { await login(id.trim(), pw); nav('/'); } catch (x) { setErr(x); } finally { setBusy(false); } };
  return <section className="card narrow"><h1>{t('drv2.login')}</h1>
    <form onSubmit={submit} aria-label={t('drv2.login')}><ErrorBox error={err} />
      <Field label={t('shop.phone')}><input type="tel" dir="ltr" autoComplete="tel" value={id} onChange={e => setId(e.target.value)} required /></Field>
      <Field label={t('shop.password')}><input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required /></Field>
      <button className="btn btn-primary btn-block" disabled={busy}>{t('shop.login.go')}</button></form>
    <p><Link to="/register">{t('drv2.register_link')}</Link> · <Link to="/forgot">{t('pwr.link')}</Link></p></section>;
}
function RegisterScreen() {
  const { t } = useI18n(); const [v, setV] = useState<Record<string, string>>({ vehicleType: '' }); const [err, setErr] = useState<unknown>(null); const [done, setDone] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', '/driver/register', { fullName: v.fullName.trim(), phone: v.phone.trim(), password: v.password, vehicleType: v.vehicleType, ...(v.email?.trim() ? { email: v.email.trim() } : {}) }); setDone(true); } catch (x) { setErr(x); } };
  if (done) return <section className="card narrow"><Notice kind="ok">{t('drv2.registered')}</Notice><Link to="/login">{t('shop.login.link')}</Link></section>;
  return <section className="card narrow"><h1>{t('drv2.register')}</h1><p className="small muted">{t('drv2.register_intro')}</p>
    <form onSubmit={submit} aria-label={t('drv2.register')}><ErrorBox error={err} />
      <Field label={t('shop.full_name')}><input value={v.fullName ?? ''} onChange={set('fullName')} required minLength={2} maxLength={120} /></Field>
      <Field label={t('shop.phone')}><input type="tel" dir="ltr" value={v.phone ?? ''} onChange={set('phone')} required maxLength={30} /></Field>
      <Field label={t('emp.email')}><input type="email" dir="ltr" value={v.email ?? ''} onChange={set('email')} /></Field>
      <Field label={t('drv.vehicle')}><select value={v.vehicleType} onChange={set('vehicleType')} required><option value="">—</option>{opts('veh.', VEHICLES).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select></Field>
      <Field label={t('shop.password')} hint={t('shop.password_hint')}><input type="password" autoComplete="new-password" value={v.password ?? ''} onChange={set('password')} required maxLength={200} /></Field>
      <button className="btn btn-primary btn-block">{t('mer.register_go')}</button></form></section>;
}

// ---------------- today's work ----------------
function Availability({ me, onChange }: { me: any; onChange: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (me.status !== 'approved') return <Notice kind="warn">{t('mer.status_is', { status: fmt(me.status, enumOf('party.st.', PARTY_ST)) })}{me.status_reason ? ` · ${me.status_reason}` : ''} {t('drv2.wait_approval')} <Link to="/documents">{t('drv2.send_docs')}</Link></Notice>;
  const on = me.availability !== 'offline';
  const toggle = async () => {
    setErr(null); setBusy(true);
    try { await api('PATCH', '/driver/availability', { availability: on ? 'offline' : 'available' }); if (!on) { const p = await currentPosition(); if (p) await api('PUT', '/driver/location', p).catch(() => undefined); } await onChange(); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return <section className="card clock-card" data-availability={me.availability}><ErrorBox error={err} />
    <p><strong>{t(on ? 'drv2.online' : 'drv2.offline')}</strong>{me.availability === 'busy' ? ` · ${t('avail.busy')}` : ''}</p>
    <button className={on ? 'btn btn-big btn-ghost' : 'btn btn-primary btn-big'} disabled={busy} onClick={toggle}>{t(on ? 'drv2.go_offline' : 'drv2.go_online')}</button>
    <p className="small muted">{t('drv2.location_hint')}</p></section>;
}
/**
 * A link that opens the phone's maps app (Google Maps or the browser) with directions to a place. Exact position when known,
 * otherwise the written address. Nothing is sent anywhere until the driver taps it; no map service is loaded inside the app.
 */
export function mapsLink(p: { lat?: unknown; lng?: unknown; text: (string | undefined | null)[] }): string | null {
  const lat = Number(p.lat), lng = Number(p.lng);
  if (p.lat !== null && p.lat !== undefined && p.lng !== null && p.lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  const q = p.text.map(x => String(x ?? '').trim()).filter(Boolean).join(', ');
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q + ', Algérie')}` : null;
}

function JobCard({ a, onDone }: { a: any; onDone: (msg?: string) => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney();
  const [mode, setMode] = useState<'' | 'decline' | 'fail'>(''); const [why, setWhy] = useState(''); const [tn, setTn] = useState(''); const [code, setCode] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const step = async (path: string, body: Record<string, unknown> = {}, msg?: string) => {
    setErr(null); setBusy(true);
    try { const p = await currentPosition(); const r = await api<any>('POST', `/driver/assignments/${a.id}/${path}`, { ...body, ...(p ?? {}) }); setMode(''); await onDone(msg ?? (r?.cashCollected ? t('drv2.collect_done', { amount: money(r.cashCollected) }) : undefined)); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const addr = a.delivery_address ?? {};
  const pickupMap = mapsLink({ lat: a.pickup_lat, lng: a.pickup_lng, text: [a.pickup_street, a.pickup_commune, a.pickup_wilaya] });
  const dropMap = mapsLink({ lat: addr.lat, lng: addr.lng, text: [addr.street, addr.commune, addr.wilaya] });
  return <li className="card" data-job={a.id}>
    <div className="approval-head"><strong dir="ltr">{a.order_no}</strong><span className="badge">{fmt(a.status, enumOf('asg.', ASG_ST))}</span><span>{t('drv2.fee', { amount: money(a.driver_fee) })}</span></div>
    <p><strong>{t('drv2.pickup_at')}:</strong> {a.pickup_name} · {a.pickup_street}, {a.pickup_commune}, {a.pickup_wilaya} {pickupMap && <a className="map-link" href={pickupMap} target="_blank" rel="noopener noreferrer" data-map="pickup">🗺 {t('drv2.map')}</a>}</p>
    <p><strong>{t('drv2.deliver_to')}:</strong> {addr.street}, {addr.commune}, {addr.wilaya}{addr.details ? ` · ${addr.details}` : ''} {dropMap && <a className="map-link" href={dropMap} target="_blank" rel="noopener noreferrer" data-map="drop">🗺 {t('drv2.map')}</a>}</p>
    <p className="small"><strong>{t('drv2.collect')}:</strong> {money(a.total)} <span className="muted">({t('drv2.cod')})</span></p>
    <ErrorBox error={err} />
    {a.status === 'assigned' && mode === '' && <div className="row"><button className="btn btn-primary" disabled={busy} onClick={() => step('accept')}>{t('drv2.accept')}</button><button className="btn btn-danger-ghost" onClick={() => setMode('decline')}>{t('drv2.decline')}</button></div>}
    {a.status === 'accepted' && <form className="subform" onSubmit={e => { e.preventDefault(); step('pickup', { trackingNo: tn.trim() }); }} aria-label={t('drv2.pickup')}>
      <Field label={t('drv2.parcel_no')} hint={t('drv2.parcel_no_hint')}><input dir="ltr" autoCapitalize="characters" value={tn} onChange={e => setTn(e.target.value)} required maxLength={30} /></Field>
      <button className="btn btn-primary" disabled={busy}>{t('drv2.pickup')}</button></form>}
    {a.status === 'picked_up' && mode === '' && <><form className="subform" onSubmit={e => { e.preventDefault(); step('deliver', { code: code.trim() }); }} aria-label={t('drv2.deliver')}>
      <Field label={t('drv2.code')} hint={t('drv2.code_hint')}><input inputMode="numeric" dir="ltr" pattern="\d{4}" maxLength={4} value={code} onChange={e => setCode(e.target.value)} required /></Field>
      <button className="btn btn-primary" disabled={busy}>{t('drv2.deliver')}</button></form>
      <button className="btn btn-small btn-danger-ghost" onClick={() => setMode('fail')}>{t('drv2.fail')}</button></>}
    {mode && <form className="subform" onSubmit={e => { e.preventDefault(); step(mode, { reason: why.trim() }, t(mode === 'decline' ? 'drv2.declined' : 'drv2.failed')); }} aria-label={t(mode === 'decline' ? 'drv2.decline' : 'drv2.fail')}>
      <Field label={t('f.reason')} hint={t(mode === 'fail' ? 'drv2.fail_hint' : 'drv2.decline_hint')}><input value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={500} /></Field>
      <div className="row"><button className="btn btn-danger" disabled={busy}>{t(mode === 'decline' ? 'drv2.decline' : 'drv2.fail')}</button><button type="button" className="btn btn-ghost" onClick={() => setMode('')}>{t('common.cancel')}</button></div></form>}
  </li>;
}
function WorkScreen() {
  const { t } = useI18n(); const money = useMoney();
  const [me, setMe] = useState<any>(null); const [jobs, setJobs] = useState<any[] | null>(null); const [cash, setCash] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const [m, j, c] = await Promise.all([api('GET', '/driver/me'), api<any[]>('GET', '/driver/assignments'), api('GET', '/driver/cash')]); setMe(m); setJobs(j); setCash(c); setErr(null); } catch (x) { setErr(x); }
  }, []);
  useEffect(() => { load(); const h = setInterval(load, POLL_MS); return () => clearInterval(h); }, [load]);
  const alert = useArrivalAlert(jobs ? jobs.filter(a => a.status === 'assigned').map(a => a.id) : null, 'msb.driver.sound');
  if (!me) return err ? <ErrorBox error={err} /> : <Loading />;
  return <div><ErrorBox error={err} />{msg && <Notice kind="ok">{msg}</Notice>}
    <Availability me={me} onChange={load} /><PushSwitch />
    {cash && Number(cash.unsettled) > 0 && <Notice kind="warn">{t('drv2.cash_held', { amount: money(cash.unsettled), n: cash.deliveries })}</Notice>}
    <h2>{t('drv2.jobs')}</h2><p className="small muted">{t('mer.refresh_hint')} <SoundSwitch on={alert.on} toggle={alert.toggle} /></p>
    {!jobs ? <Loading /> : jobs.length === 0 ? <Notice>{t('drv2.no_jobs')}</Notice> : <ul className="cards">{jobs.map(a => <JobCard key={a.id} a={a} onDone={async m => { setMsg(m ?? null); await load(); }} />)}</ul>}
  </div>;
}
function HistoryScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney(); const when = useWhen(); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api<any[]>('GET', '/driver/assignments?history=true').then(setRows).catch(setErr); }, []);
  if (err) return <ErrorBox error={err} />; if (!rows) return <Loading />;
  return <div><h1>{t('drv2.nav.history')}</h1>{rows.length === 0 ? <Notice>{t('drv2.no_history')}</Notice> : <ul className="list">{rows.map(a => <li key={a.id} data-past={a.id}><div className="approval-head"><strong dir="ltr">{a.order_no}</strong><span className="badge">{fmt(a.status, enumOf('asg.', ASG_ST))}</span><span>{money(a.driver_fee)}</span><span className="muted small">{when(a.assigned_at)}</span></div></li>)}</ul>}</div>;
}
function MoneyScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney(); const when = useWhen();
  const [e, setE] = useState<any>(null); const [cash, setCash] = useState<any>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { Promise.all([api('GET', '/driver/earnings'), api('GET', '/driver/cash')]).then(([a, b]) => { setE(a); setCash(b); }).catch(setErr); }, []);
  if (err) return <ErrorBox error={err} />; if (!e || !cash) return <Loading />;
  return <div><h1>{t('drv2.nav.money')}</h1>
    <section className="card" data-cash><h2>{t('drv2.cash_title')}</h2><p className="total"><strong>{money(cash.unsettled)}</strong></p><p className="small muted">{t('drv2.cash_hint', { n: cash.deliveries })}</p></section>
    <section className="card" data-pending><h2>{t('drv2.earned_title')}</h2>
      <dl className="facts"><div><dt>{t('dc.deliveries')}</dt><dd>{e.pending.deliveries}</dd></div><div><dt>{t('stl.delivery_fees')}</dt><dd>{money(e.pending.fees)}</dd></div><div><dt>{t('stl.bonuses')}</dt><dd>{money(e.pending.bonuses)}</dd></div><div><dt>{t('stl.deductions')}</dt><dd>−{money(e.pending.deductions)}</dd></div><div><dt>{t('stl.net')}</dt><dd><strong>{money(e.pending.net)}</strong></dd></div></dl>
      <p className="small muted">{t('drv2.earned_hint')}</p></section>
    <h2>{t('drv2.settlements')}</h2>{(e.settlements ?? []).length === 0 ? <p className="muted">{t('mer.no_settlements')}</p> : <ul className="list">{e.settlements.map((s: any) => <li key={s.id} data-settlement={s.id}><div className="approval-head"><span>{t('stl.up_to')} {String(s.up_to).slice(0, 10)}</span><span className="badge">{fmt(s.status, enumOf('stl.st.', SETTLE_ST))}</span><strong>{money(s.net)}</strong>{s.paid_at && <span className="small muted">{when(s.paid_at)}</span>}</div></li>)}</ul>}
  </div>;
}

function DocumentsScreen() {
  const { t } = useI18n(); const { profile } = useParty();
  return <div><h1>{t('drv2.nav.docs')}</h1><p className="small muted">{t('drv2.docs_intro')}</p>{profile && <Files purpose="driver_document" entityId={profile.id} canUpload />}</div>;
}

export function DriverRoutes() {
  return <Routes><Route element={<Shell />}>
    <Route path="login" element={<LoginScreen />} /><Route path="register" element={<RegisterScreen />} /><Route path="forgot" element={<ForgotPassword minLength={12} />} />
    <Route index element={<Signed><WorkScreen /></Signed>} /><Route path="history" element={<Signed><HistoryScreen /></Signed>} />
    <Route path="money" element={<Signed><MoneyScreen /></Signed>} /><Route path="help" element={<Signed><HelpScreen base="/driver" ordersPath={null} /></Signed>} />
    <Route path="documents" element={<Signed><DocumentsScreen /></Signed>} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route></Routes>;
}
export function DriverProviders({ children }: { children: ReactNode }) { return <I18nProvider><PartyAuthProvider type="driver">{children}</PartyAuthProvider></I18nProvider>; }
export function configureDriver() { configureSession({ key: 'msb.driver.refresh', persistent: true, app: 'driver' }); }
export function DriverApp() { return <DriverProviders><BrowserRouter basename="/driver"><DriverRoutes /></BrowserRouter></DriverProviders>; }
