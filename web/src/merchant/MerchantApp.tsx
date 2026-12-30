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
import { InsightsPanel } from '../components/InsightsPanel';
import { OfflineNotice } from '../components/Offline';
import { PushSwitch } from '../components/PushSwitch';

const ORDER_ST = ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed', 'rejected', 'cancelled', 'delivery_failed'];
const PARTY_ST = ['pending', 'approved', 'suspended', 'rejected'];
const SETTLE_ST = ['draft', 'pending_approval', 'approved', 'paid', 'cancelled'];
/** The steps a merchant may take, in the order the server allows them. A refusal needs a reason. */
export const NEXT_STEP: Record<string, string> = { pending: 'accepted', accepted: 'preparing', preparing: 'ready' };
const ACTIVE = ['pending', 'accepted', 'preparing', 'ready'];
const POLL_MS = 30_000;

function Shell() {
  const { t, lang, setLang } = useI18n(); const { profile, logout } = useParty();
  const change = async (l: Lang) => { setLang(l); if (profile) { try { await api('PATCH', '/me/language', { language: l }); } catch { /* the screen already changed */ } } };
  const tabs: [string, string, string][] = [['/', 'mer.nav.orders', '🧾'], ['/products', 'mer.nav.products', '🍕'], ['/branches', 'mer.nav.branches', '🏪'], ['/money', 'mer.nav.money', '💰'], ['/help', 'shop.nav.help', '💬']];
  return <div className="app-shell">
    <header className="app-top"><Link to="/" className="brand-mini"><img src="/favicon.svg" alt="" width="28" height="28" /><strong>MISSOUBLIN</strong><small>{t('mer.app')}</small></Link>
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
/** Shows the shop's approval status; nothing can be sold before approval, so the other screens explain that instead of failing. */
function useShop() {
  const [me, setMe] = useState<any>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api('GET', '/merchant/me').then(setMe).catch(setErr); }, []);
  return { me, err };
}
function NotApproved({ me }: { me: any }) {
  const { t } = useI18n(); const fmt = useFormat();
  return <Notice kind="warn">{t('mer.status_is', { status: fmt(me.status, enumOf('party.st.', PARTY_ST)) })}{me.status_reason ? ` · ${me.status_reason}` : ''} {t('mer.wait_approval')}</Notice>;
}

// ---------------- sign-in and sign-up ----------------
function LoginScreen() {
  const { t } = useI18n(); const { login, profile } = useParty(); const nav = useNavigate();
  const [id, setId] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (profile) return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); setBusy(true); try { await login(id.trim(), pw); nav('/'); } catch (x) { setErr(x); } finally { setBusy(false); } };
  return <section className="card narrow"><h1>{t('mer.login')}</h1>
    <form onSubmit={submit} aria-label={t('mer.login')}><ErrorBox error={err} />
      <Field label={t('login.identifier')}><input dir="ltr" autoComplete="username" value={id} onChange={e => setId(e.target.value)} required /></Field>
      <Field label={t('shop.password')}><input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required /></Field>
      <button className="btn btn-primary btn-block" disabled={busy}>{t('shop.login.go')}</button></form>
    <p><Link to="/register">{t('mer.register_link')}</Link> · <Link to="/forgot">{t('pwr.link')}</Link></p></section>;
}
function RegisterScreen() {
  const { t } = useI18n(); const [v, setV] = useState<Record<string, string>>({}); const [err, setErr] = useState<unknown>(null); const [done, setDone] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', '/merchant/register', { businessName: v.businessName.trim(), ownerName: v.ownerName.trim(), email: v.email.trim(), phone: v.phone.trim(), password: v.password, ...(v.registrationNo?.trim() ? { registrationNo: v.registrationNo.trim() } : {}) }); setDone(true); } catch (x) { setErr(x); } };
  if (done) return <section className="card narrow"><Notice kind="ok">{t('mer.registered')}</Notice><Link to="/login">{t('shop.login.link')}</Link></section>;
  return <section className="card narrow"><h1>{t('mer.register')}</h1><p className="muted small">{t('mer.register_intro')}</p>
    <form onSubmit={submit} aria-label={t('mer.register')}><ErrorBox error={err} />
      <Field label={t('mer.business_name')}><input value={v.businessName ?? ''} onChange={set('businessName')} required minLength={2} maxLength={150} /></Field>
      <Field label={t('mer.owner_name')}><input value={v.ownerName ?? ''} onChange={set('ownerName')} required minLength={2} maxLength={120} /></Field>
      <Field label={t('emp.email')}><input type="email" dir="ltr" value={v.email ?? ''} onChange={set('email')} required /></Field>
      <Field label={t('shop.phone')}><input type="tel" dir="ltr" value={v.phone ?? ''} onChange={set('phone')} required maxLength={30} /></Field>
      <Field label={t('sup.registration')}><input dir="ltr" value={v.registrationNo ?? ''} onChange={set('registrationNo')} maxLength={50} /></Field>
      <Field label={t('shop.password')} hint={t('shop.password_hint')}><input type="password" autoComplete="new-password" value={v.password ?? ''} onChange={set('password')} required maxLength={200} /></Field>
      <button className="btn btn-primary btn-block">{t('mer.register_go')}</button></form></section>;
}

// ---------------- orders ----------------
function OrderCard({ o, onDone }: { o: any; onDone: () => Promise<void> }) {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney(); const when = useWhen();
  const [d, setD] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [refusing, setRefusing] = useState(false); const [why, setWhy] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { api('GET', `/merchant/orders/${o.id}`).then(setD).catch(setErr); }, [o.id, o.status]);
  const go = async (to: string, reason?: string) => { setErr(null); setBusy(true); try { await api('POST', `/merchant/orders/${o.id}/transition`, { to, ...(reason ? { reason } : {}) }); setRefusing(false); await onDone(); } catch (x) { setErr(x); } finally { setBusy(false); } };
  const next = NEXT_STEP[o.status];
  return <li className="card" data-order={o.id}>
    <div className="approval-head"><strong dir="ltr">{o.order_no}</strong><span className="badge">{fmt(o.status, enumOf('ord.st.', ORDER_ST))}</span><span>{money(o.total)}</span><span className="muted small">{when(o.created_at)}</span></div>
    {o.scheduled_for && <p className="small"><strong>{t('mer.scheduled_for')}:</strong> {when(o.scheduled_for)}</p>}
    <ErrorBox error={err} />
    {d && <><ul>{(d.items ?? []).map((i: any, n: number) => <li key={n}><strong>{i.qty} ×</strong> {i.name}</li>)}</ul>{d.notes && <p className="small" dir="auto"><strong>{t('shop.notes')}:</strong> {d.notes}</p>}
      <p className="small muted">{d.delivery_address?.commune}, {d.delivery_address?.wilaya}</p>
      {d.parcel?.tracking_no && ['accepted', 'preparing', 'ready'].includes(o.status) && <p className="parcel-label" data-label><span className="small">{t('mer.label')}</span> <strong dir="ltr">{d.parcel.tracking_no}</strong></p>}</>}
    <div className="row">
      {next && <button className="btn btn-primary" disabled={busy} onClick={() => go(next)}>{t(`mer.do.${next}`)}</button>}
      {o.status === 'pending' && !refusing && <button className="btn btn-danger-ghost" onClick={() => setRefusing(true)}>{t('mer.do.rejected')}</button>}
    </div>
    {refusing && <form className="subform" onSubmit={e => { e.preventDefault(); go('rejected', why.trim()); }} aria-label={t('mer.do.rejected')}><Field label={t('f.reason')} hint={t('mer.reject_hint')}><input value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={500} /></Field><button className="btn btn-danger">{t('mer.do.rejected')}</button></form>}
    {o.status === 'ready' && <p className="small muted">{t('mer.ready_hint')}</p>}
  </li>;
}
function OrdersScreen() {
  const { t } = useI18n(); const { me, err: meErr } = useShop();
  const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [all, setAll] = useState(false);
  const load = useCallback(async () => { try { setRows(await api('GET', '/merchant/orders')); setErr(null); } catch (x) { setErr(x); } }, []);
  useEffect(() => { load(); const h = setInterval(load, POLL_MS); return () => clearInterval(h); }, [load]);
  const shown = (rows ?? []).filter(o => all || ACTIVE.includes(o.status));
  const waiting = (rows ?? []).filter(o => o.status === 'pending').length;
  const alert = useArrivalAlert(rows ? rows.filter(o => o.status === 'pending').map(o => o.id) : null, 'msb.merchant.sound');
  return <div><h1>{t('mer.nav.orders')}</h1><ErrorBox error={meErr ?? err} />{me && me.status === 'approved' && <InsightsPanel scope="merchant" compact />}{me && me.status !== 'approved' && <NotApproved me={me} />}
    {waiting > 0 && <Notice kind="warn">{t('mer.waiting', { n: waiting })}</Notice>}
    <label className="check"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> {t('mer.show_finished')}</label>
    <p className="small muted">{t('mer.refresh_hint')} <SoundSwitch on={alert.on} toggle={alert.toggle} /></p><PushSwitch />
    {!rows ? <Loading /> : shown.length === 0 ? <Notice>{t('mer.no_orders')}</Notice> : <ul className="cards">{shown.map(o => <OrderCard key={o.id} o={o} onDone={load} />)}</ul>}
  </div>;
}

// ---------------- products ----------------
function ProductRow({ p, onDone }: { p: any; onDone: () => Promise<void> }) {
  const { t } = useI18n(); const money = useMoney(); const [edit, setEdit] = useState(false); const [variant, setVariant] = useState(false); const [pics, setPics] = useState(false);
  const [price, setPrice] = useState(String(p.base_price)); const [stock, setStock] = useState(p.stock_qty === null || p.stock_qty === undefined ? '' : String(p.stock_qty)); const [vn, setVn] = useState(''); const [vp, setVp] = useState(''); const [err, setErr] = useState<unknown>(null);
  const patch = async (body: Record<string, unknown>) => { setErr(null); try { await api('PATCH', `/merchant/products/${p.id}`, body); setEdit(false); await onDone(); } catch (x) { setErr(x); } };
  const save = (e: FormEvent) => { e.preventDefault(); patch({ basePrice: Number(price), ...(p.track_stock && stock !== '' ? { stockQty: Math.trunc(Number(stock)) } : {}) }); };
  const addVariant = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/merchant/products/${p.id}/variants`, { name: vn.trim(), price: Number(vp) }); setVn(''); setVp(''); setVariant(false); await onDone(); } catch (x) { setErr(x); } };
  return <li className="card" data-product={p.id}>
    <div className="approval-head"><strong>{p.name}</strong><span>{money(p.base_price)}</span>{p.track_stock && <span className="small">{t('mer.stock', { n: p.stock_qty ?? 0 })}</span>}{!p.active && <span className="badge badge-muted">{t('mer.hidden')}</span>}</div>
    {(p.variants ?? []).length > 0 && <p className="small">{p.variants.map((v: any) => `${v.name} (${money(v.price)})`).join(' · ')}</p>}
    <ErrorBox error={err} />
    <div className="row"><button className="btn btn-small" onClick={() => setEdit(!edit)}>{t('common.edit')}</button>
      <button className="btn btn-small btn-ghost" onClick={() => patch({ active: !p.active })}>{t(p.active ? 'mer.hide' : 'mer.show')}</button>
      <button className="btn btn-small btn-ghost" onClick={() => setVariant(!variant)}>{t('mer.add_variant')}</button>
      <button className="btn btn-small btn-ghost" aria-expanded={pics} onClick={() => setPics(!pics)}>{t('mer.pictures')}</button></div>
    {pics && <Files purpose="product_image" entityId={p.id} canUpload imagesOnly title="mer.pictures" />}
    {edit && <form className="subform row" onSubmit={save} aria-label={t('mer.edit_product', { name: p.name })}>
      <Field label={t('mer.price')}><input type="number" step="0.01" min={0} value={price} onChange={e => setPrice(e.target.value)} required /></Field>
      {p.track_stock && <Field label={t('mer.stock_qty')}><input type="number" step={1} min={0} value={stock} onChange={e => setStock(e.target.value)} /></Field>}
      <button className="btn btn-primary">{t('common.save')}</button></form>}
    {variant && <form className="subform row" onSubmit={addVariant} aria-label={t('mer.add_variant')}><Field label={t('mer.variant_name')}><input value={vn} onChange={e => setVn(e.target.value)} required maxLength={100} /></Field><Field label={t('mer.variant_price')} hint={t('mer.variant_price_hint')}><input type="number" step="0.01" min={0} value={vp} onChange={e => setVp(e.target.value)} required /></Field><button className="btn btn-primary">{t('mer.add_variant')}</button></form>}
  </li>;
}
function ProductsScreen() {
  const { t } = useI18n(); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null);
  const [v, setV] = useState<Record<string, any>>({ trackStock: false }); const [ok, setOk] = useState(false);
  const load = useCallback(async () => { try { setRows(await api('GET', '/merchant/products')); } catch (x) { setErr(x); } }, []);
  useEffect(() => { load(); }, [load]);
  const add = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', '/merchant/products', { name: String(v.name).trim(), basePrice: Number(v.basePrice), ...(String(v.description ?? '').trim() ? { description: String(v.description).trim() } : {}), ...(v.trackStock ? { trackStock: true, stockQty: Math.trunc(Number(v.stockQty || 0)) } : {}) }); setV({ trackStock: false }); setOk(true); await load(); } catch (x) { setErr(x); } };
  return <div><h1>{t('mer.nav.products')}</h1><ErrorBox error={err} />
    <details className="card"><summary><strong>{t('mer.new_product')}</strong></summary><form onSubmit={add} aria-label={t('mer.new_product')}>{ok && <Notice kind="ok">{t('mer.product_added')}</Notice>}
      <Field label={t('f.name')}><input value={v.name ?? ''} onChange={e => setV(o => ({ ...o, name: e.target.value }))} required maxLength={150} /></Field>
      <Field label={t('mer.price')} hint={t('mer.price_hint')}><input type="number" step="0.01" min={0} value={v.basePrice ?? ''} onChange={e => setV(o => ({ ...o, basePrice: e.target.value }))} required /></Field>
      <Field label={t('vac.description')}><textarea rows={2} value={v.description ?? ''} onChange={e => setV(o => ({ ...o, description: e.target.value }))} maxLength={1000} /></Field>
      <label className="check"><input type="checkbox" checked={!!v.trackStock} onChange={e => setV(o => ({ ...o, trackStock: e.target.checked }))} /> {t('mer.track_stock')}</label>
      {v.trackStock && <Field label={t('mer.stock_qty')}><input type="number" step={1} min={0} value={v.stockQty ?? ''} onChange={e => setV(o => ({ ...o, stockQty: e.target.value }))} required /></Field>}
      <button className="btn btn-primary btn-block">{t('mer.new_product')}</button></form></details>
    {!rows ? <Loading /> : rows.length === 0 ? <Notice>{t('mer.no_products')}</Notice> : <ul className="cards">{rows.map(p => <ProductRow key={p.id} p={p} onDone={load} />)}</ul>}
  </div>;
}

// ---------------- branches ----------------
function BranchesScreen() {
  const { t } = useI18n(); const { me } = useShop(); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [v, setV] = useState<Record<string, string>>({});
  const load = useCallback(async () => { try { setRows(await api('GET', '/merchant/branches')); } catch (x) { setErr(x); } }, []);
  useEffect(() => { load(); }, [load]);
  const toggle = async (b: any) => { setErr(null); try { await api('PATCH', `/merchant/branches/${b.id}/accepting`, { accepting: !b.accepting_orders }); await load(); } catch (x) { setErr(x); } };
  const add = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', '/merchant/branches', { name: v.name.trim(), wilaya: v.wilaya.trim(), commune: v.commune.trim(), street: v.street.trim() }); setV({}); await load(); } catch (x) { setErr(x); } };
  const set = (k: string) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  return <div><h1>{t('mer.nav.branches')}</h1><ErrorBox error={err} /><p className="small muted">{t('mer.accepting_hint')}</p>
    {!rows ? <Loading /> : rows.length === 0 ? <Notice kind="warn">{t('mer.no_branch')}</Notice> : <ul className="cards">{rows.map(b => <li key={b.id} className="card" data-branch={b.id}>
      <div className="approval-head"><strong>{b.name}</strong><span className="small">{b.street}, {b.commune}, {b.wilaya}</span><span className={b.accepting_orders ? 'badge' : 'badge badge-warn'}>{t(b.accepting_orders ? 'mer.open' : 'mer.paused')}</span></div>
      <button className="btn" onClick={() => toggle(b)}>{t(b.accepting_orders ? 'mer.pause_orders' : 'mer.resume_orders')}</button></li>)}</ul>}
    <details className="card"><summary><strong>{t('mer.new_branch')}</strong></summary><form onSubmit={add} aria-label={t('mer.new_branch')}>
      <Field label={t('f.name')}><input value={v.name ?? ''} onChange={set('name')} required maxLength={120} /></Field>
      <Field label={t('shop.wilaya')}><input value={v.wilaya ?? ''} onChange={set('wilaya')} required maxLength={80} /></Field>
      <Field label={t('shop.commune')}><input value={v.commune ?? ''} onChange={set('commune')} required maxLength={80} /></Field>
      <Field label={t('shop.street')}><input value={v.street ?? ''} onChange={set('street')} required maxLength={200} /></Field>
      <button className="btn btn-primary btn-block">{t('mer.new_branch')}</button></form></details>
    {me && <section className="card"><p className="small muted">{t('mer.docs_intro')}</p><Files purpose="merchant_document" entityId={me.id} canUpload title="files.merchant_docs" /></section>}
  </div>;
}

// ---------------- money ----------------
function MoneyScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney(); const when = useWhen();
  const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [open, setOpen] = useState<string | null>(null); const [d, setD] = useState<any>(null);
  useEffect(() => { api<any[]>('GET', '/merchant/settlements').then(setRows).catch(setErr); }, []);
  const show = async (id: string) => { if (open === id) { setOpen(null); return; } setOpen(id); setD(null); try { setD(await api('GET', `/merchant/settlements/${id}`)); } catch (x) { setErr(x); } };
  return <div><h1>{t('mer.nav.money')}</h1><p className="small muted">{t('mer.money_intro')}</p><ErrorBox error={err} />
    {!rows ? <Loading /> : rows.length === 0 ? <Notice>{t('mer.no_settlements')}</Notice> : <ul className="cards">{rows.map(s => <li key={s.id} className="card" data-settlement={s.id}>
      <div className="approval-head"><strong>{t('stl.up_to')} {String(s.up_to).slice(0, 10)}</strong><span className="badge">{fmt(s.status, enumOf('stl.st.', SETTLE_ST))}</span><strong>{money(s.net)}</strong></div>
      <dl className="facts"><div><dt>{t('stl.sales')}</dt><dd>{money(s.sales)}</dd></div><div><dt>{t('stl.commission')}</dt><dd>−{money(s.commission)}</dd></div><div><dt>{t('stl.refunds')}</dt><dd>−{money(s.refunds)}</dd></div><div><dt>{t('stl.adjustments')}</dt><dd>{money(s.adjustments)}</dd></div><div><dt>{t('stl.fees')}</dt><dd>−{money(s.fees)}</dd></div></dl>
      {s.paid_at && <p className="small">{t('stl.paid_at')}: {when(s.paid_at)}{s.payment_reference ? <> · <span dir="ltr">{s.payment_reference}</span></> : null}</p>}
      <button className="btn btn-small btn-ghost" aria-expanded={open === s.id} onClick={() => show(s.id)}>{t('common.details')}</button>
      {open === s.id && (d ? <table className="table"><tbody>{(d.lines ?? []).map((l: any, n: number) => <tr key={n}><td dir="ltr">{l.order_no ?? '—'}</td><td>{l.kind}</td><td>{money(l.amount)}</td></tr>)}</tbody></table> : <Loading />)}
    </li>)}</ul>}
  </div>;
}

export function MerchantRoutes() {
  return <Routes><Route element={<Shell />}>
    <Route path="login" element={<LoginScreen />} /><Route path="register" element={<RegisterScreen />} /><Route path="forgot" element={<ForgotPassword minLength={12} />} />
    <Route index element={<Signed><OrdersScreen /></Signed>} /><Route path="products" element={<Signed><ProductsScreen /></Signed>} />
    <Route path="branches" element={<Signed><BranchesScreen /></Signed>} /><Route path="money" element={<Signed><MoneyScreen /></Signed>} />
    <Route path="help" element={<Signed><HelpScreen base="/merchant" ordersPath="/merchant/orders" /></Signed>} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route></Routes>;
}
export function MerchantProviders({ children }: { children: ReactNode }) { return <I18nProvider><PartyAuthProvider type="merchant">{children}</PartyAuthProvider></I18nProvider>; }
export function configureMerchant() { configureSession({ key: 'msb.merchant.refresh', persistent: true, app: 'merchant' }); }
export function MerchantApp() { return <MerchantProviders><BrowserRouter basename="/merchant"><MerchantRoutes /></BrowserRouter></MerchantProviders>; }
void opts;
