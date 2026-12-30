import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, Navigate, NavLink, Outlet, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, configureSession } from '../api';
import { I18nProvider, LANGUAGES, Lang, LOCALE, useI18n } from '../i18n';
import { ErrorBox, Field, formatValue, Loading, Notice } from '../components/ui';
import { enumOf, opts, useFormat } from '../components/Resource';
import { ForgotPassword } from '../components/PasswordReset';
import { PartyAuthProvider, useParty } from './shopAuth';
import { Files } from '../components/Files';
import { OfflineNotice } from '../components/Offline';
import { PushSwitch } from '../components/PushSwitch';
import { ChatBox } from '../components/Chat';

const ORDER_ST = ['pending', 'accepted', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'completed', 'rejected', 'cancelled', 'delivery_failed'];
const TICKET_ST = ['new', 'assigned', 'in_progress', 'waiting_customer', 'escalated', 'resolved', 'closed'];
const TICKET_CAT = ['order_problem', 'delivery_delay', 'missing_parcel', 'damaged_goods', 'payment', 'refund', 'merchant_complaint', 'driver_complaint', 'account_problem', 'technical_issue', 'other'];
const LOYALTY_KIND = ['earn', 'redeem', 'adjust'];
const PARCEL_ST = ['created', 'assigned', 'picked_up', 'delivered', 'failed', 'cancelled'];

export function useMoney() { const { t, lang } = useI18n(); return useCallback((v: unknown) => formatValue(v, 'DZD', LOCALE[lang], t), [t, lang]); }
export function useWhen() { const { lang } = useI18n(); return useCallback((v: unknown) => (v ? new Date(String(v)).toLocaleString(LOCALE[lang]) : '—'), [lang]); }
/** A fresh key per checkout attempt: pressing the button twice, or a retry after a lost connection, never places two orders. */
export const newIdempotencyKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

// ---------------- shell ----------------
function Shell() {
  const { t, lang, setLang } = useI18n(); const { profile } = useParty();
  const change = async (l: Lang) => { setLang(l); if (profile) { try { await api('PATCH', '/me/language', { language: l }); } catch { /* the screen already changed */ } } };
  const tabs: [string, string, string][] = [['/', 'shop.nav.home', '🏠'], ['/cart', 'shop.nav.cart', '🛒'], ['/orders', 'shop.nav.orders', '📦'], ['/help', 'shop.nav.help', '💬'], ['/account', 'shop.nav.account', '👤']];
  return <div className="app-shell">
    <header className="app-top"><Link to="/" className="brand-mini"><img src="/favicon.svg" alt="" width="28" height="28" /><strong>MISSOUBLIN</strong></Link>
      <select aria-label={t('common.language')} value={lang} onChange={e => change(e.target.value as Lang)}>{LANGUAGES.map(l => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}</select></header><OfflineNotice />
    <main className="app-main"><Outlet /></main>
    {profile && <nav className="app-tabs" aria-label={t('nav.label')}>{tabs.map(([to, k, i]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'tab-link active' : 'tab-link')}><span aria-hidden="true">{i}</span>{t(k)}</NavLink>)}</nav>}
  </div>;
}
function Signed({ children }: { children: ReactNode }) {
  const { profile, ready } = useParty();
  if (!ready) return <Loading />;
  if (!profile) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

// ---------------- sign-in, registration, phone check ----------------
function LoginScreen() {
  const { t } = useI18n(); const { login, profile } = useParty(); const nav = useNavigate(); const [sp] = useSearchParams();
  const [phone, setPhone] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  if (profile) return <Navigate to="/" replace />;
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); setBusy(true); try { await login(phone.trim(), pw); nav('/'); } catch (x) { setErr(x); } finally { setBusy(false); } };
  return <section className="card narrow"><h1>{t('shop.login.title')}</h1><p className="muted">{t('shop.tagline')}</p>
    <form onSubmit={submit} aria-label={t('shop.login.title')}><ErrorBox error={err} />{sp.get('verified') === '1' && <Notice kind="ok">{t('shop.verify.done')}</Notice>}
      <Field label={t('shop.phone')}><input type="tel" dir="ltr" autoComplete="tel" value={phone} onChange={e => setPhone(e.target.value)} required maxLength={30} /></Field>
      <Field label={t('shop.password')}><input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} required /></Field>
      <button className="btn btn-primary btn-block" disabled={busy}>{t('shop.login.go')}</button></form>
    <p><Link to="/register">{t('shop.register.link')}</Link> · <Link to="/forgot">{t('pwr.link')}</Link> · <Link to="/track">{t('shop.track.link')}</Link></p>
  </section>;
}
function RegisterScreen() {
  const { t, lang } = useI18n(); const nav = useNavigate();
  const [v, setV] = useState({ phone: '', fullName: '', password: '' }); const [err, setErr] = useState<unknown>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', '/shop/register', { phone: v.phone.trim(), fullName: v.fullName.trim(), password: v.password, language: lang }); nav(`/verify?phone=${encodeURIComponent(v.phone.trim())}`); } catch (x) { setErr(x); } };
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  return <section className="card narrow"><h1>{t('shop.register.title')}</h1>
    <form onSubmit={submit} aria-label={t('shop.register.title')}><ErrorBox error={err} />
      <Field label={t('shop.full_name')}><input autoComplete="name" value={v.fullName} onChange={set('fullName')} required minLength={2} maxLength={120} /></Field>
      <Field label={t('shop.phone')} hint={t('shop.phone_hint')}><input type="tel" dir="ltr" autoComplete="tel" value={v.phone} onChange={set('phone')} required maxLength={30} /></Field>
      <Field label={t('shop.password')} hint={t('shop.password_hint')}><input type="password" autoComplete="new-password" value={v.password} onChange={set('password')} required maxLength={200} /></Field>
      <button className="btn btn-primary btn-block">{t('shop.register.go')}</button></form>
    <p><Link to="/login">{t('shop.login.link')}</Link></p></section>;
}
function VerifyScreen() {
  const { t } = useI18n(); const nav = useNavigate(); const [sp] = useSearchParams(); const phone = sp.get('phone') ?? '';
  const [p, setP] = useState(phone); const [code, setCode] = useState(''); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', '/shop/phone/verify', { phone: p.trim(), code: code.trim() }); nav('/login?verified=1'); } catch (x) { setErr(x); } };
  const resend = async () => { setErr(null); setMsg(null); try { await api('POST', '/shop/phone/resend', { phone: p.trim() }); setMsg(t('shop.verify.resent')); } catch (x) { setErr(x); } };
  return <section className="card narrow"><h1>{t('shop.verify.title')}</h1><p className="muted">{t('shop.verify.intro')}</p>
    <form onSubmit={submit} aria-label={t('shop.verify.title')}><ErrorBox error={err} />{msg && <Notice kind="ok">{msg}</Notice>}
      <Field label={t('shop.phone')}><input type="tel" dir="ltr" value={p} onChange={e => setP(e.target.value)} required /></Field>
      <Field label={t('shop.verify.code')}><input inputMode="numeric" dir="ltr" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value)} required /></Field>
      <button className="btn btn-primary btn-block">{t('shop.verify.go')}</button></form>
    <button className="btn btn-ghost" onClick={resend}>{t('shop.verify.resend')}</button></section>;
}

// ---------------- browsing ----------------
function HomeScreen() {
  const { t, lang } = useI18n(); const [cats, setCats] = useState<any[]>([]); const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api<any[]>('GET', '/shop/categories').then(setCats).catch(() => setCats([])); }, []);
  const load = useCallback(async () => { setErr(null); const p = new URLSearchParams(Object.entries({ q, category: cat }).filter(([, v]) => v)).toString(); try { setRows(await api('GET', `/shop/merchants${p ? `?${p}` : ''}`)); } catch (x) { setErr(x); } }, [q, cat]);
  useEffect(() => { load(); }, [cat]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = (names: Record<string, string> | null, code: string) => names?.[lang] ?? names?.fr ?? code;
  return <div>
    <form className="search" onSubmit={e => { e.preventDefault(); load(); }} role="search"><input type="search" aria-label={t('shop.search')} placeholder={t('shop.search')} value={q} onChange={e => setQ(e.target.value)} /><button className="btn">{t('shop.search_go')}</button></form>
    <div className="chips" role="group" aria-label={t('shop.categories')}><button className={cat === '' ? 'chip active' : 'chip'} aria-pressed={cat === ''} onClick={() => setCat('')}>{t('common.all')}</button>{cats.map(c => <button key={c.code} className={cat === c.code ? 'chip active' : 'chip'} aria-pressed={cat === c.code} onClick={() => setCat(c.code)}>{name(c.names, c.code)}</button>)}</div>
    <ErrorBox error={err} />{!rows && !err && <Loading />}
    {rows && rows.length === 0 && <Notice>{t('shop.no_merchants')}</Notice>}
    {rows && <ul className="cards">{rows.map(m => { const open = (m.branches ?? []).some((b: any) => b.accepting); return <li key={m.id} className="card merchant" data-merchant={m.id}><Link to={`/m/${m.id}`}><strong>{m.name}</strong></Link>
      <span className="muted small">{name(m.category_names, m.category_code)}{m.branches?.[0] ? ` · ${m.branches[0].wilaya}` : ''}</span>
      <span className="small">{m.avg_rating === null || m.avg_rating === undefined ? t('shop.no_reviews') : `★ ${Number(m.avg_rating).toFixed(1)} (${m.review_count})`}</span>
      {!open && <span className="badge badge-warn">{t('shop.closed_now')}</span>}</li>; })}</ul>}
  </div>;
}
function MerchantScreen() {
  const { t } = useI18n(); const money = useMoney(); const { id } = useParams(); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null); const [added, setAdded] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  useEffect(() => { api<any[]>('GET', `/shop/merchants/${id}/products`).then(setRows).catch(setErr); }, [id]);
  const add = async (p: any) => {
    setErr(null); setAdded(null);
    try {
      const cart = await api<any>('GET', '/shop/cart'); const variantId = picked[p.id] || undefined;
      const existing = (cart.items ?? []).find((i: any) => i.product_id === p.id && (i.variant_id ?? undefined) === variantId);
      await api('PUT', '/shop/cart/items', { productId: p.id, ...(variantId ? { variantId } : {}), qty: Math.min(99, (existing?.qty ?? 0) + 1) });
      setAdded(p.name);
    } catch (x) { setErr(x); }
  };
  return <div><ErrorBox error={err} />{added && <Notice kind="ok">{t('shop.added', { name: added })} <Link to="/cart">{t('shop.see_cart')}</Link></Notice>}
    {!rows && !err && <Loading />}{rows && rows.length === 0 && <Notice>{t('shop.no_products')}</Notice>}
    {rows && <ul className="cards">{rows.map(p => <li key={p.id} className="card product" data-product={p.id}>{p.image_id && <img className="product-img" src={`/v1/public/images/${p.image_id}`} alt="" loading="lazy" />}<strong>{p.name}</strong>{p.description && <p className="small muted" dir="auto">{p.description}</p>}
      <span>{money(p.base_price)}</span>
      {(p.variants ?? []).length > 0 && <select aria-label={t('shop.variant')} value={picked[p.id] ?? ''} onChange={e => setPicked(o => ({ ...o, [p.id]: e.target.value }))}><option value="">{t('shop.variant_base')}</option>{p.variants.map((v: any) => <option key={v.id} value={v.id}>{v.name} · {money(v.price)}</option>)}</select>}
      {p.available ? <button className="btn btn-primary" onClick={() => add(p)}>{t('shop.add')}</button> : <span className="badge badge-muted">{t('shop.unavailable')}</span>}</li>)}</ul>}
  </div>;
}

// ---------------- cart and checkout ----------------
function CartScreen() {
  const { t } = useI18n(); const money = useMoney(); const nav = useNavigate();
  const [cart, setCart] = useState<any>(null); const [err, setErr] = useState<unknown>(null);
  const load = useCallback(async () => { try { setCart(await api('GET', '/shop/cart')); } catch (x) { setErr(x); } }, []);
  useEffect(() => { load(); }, [load]);
  const setQty = async (i: any, qty: number) => { setErr(null); try { setCart(await api('PUT', '/shop/cart/items', { productId: i.product_id, ...(i.variant_id ? { variantId: i.variant_id } : {}), qty })); } catch (x) { setErr(x); } };
  if (!cart && !err) return <Loading />;
  return <div><h1>{t('shop.nav.cart')}</h1><ErrorBox error={err} />
    {cart && cart.items.length === 0 ? <Notice>{t('shop.cart_empty')} <Link to="/">{t('shop.browse')}</Link></Notice> : cart && <>
      <ul className="list">{cart.items.map((i: any) => <li key={i.id} data-item={i.id}><div className="approval-head"><span>{i.product_name}{i.variant_name ? ` · ${i.variant_name}` : ''}</span><span>{money(i.unit_price)}</span>
        <div className="row qty"><button className="btn btn-small" aria-label={t('shop.less', { name: i.product_name })} onClick={() => setQty(i, i.qty - 1)}>−</button><span aria-live="polite">{i.qty}</span><button className="btn btn-small" aria-label={t('shop.more', { name: i.product_name })} disabled={i.qty >= 99} onClick={() => setQty(i, i.qty + 1)}>+</button></div></div>
        {i.product_active === false && <span className="badge badge-warn">{t('shop.unavailable')}</span>}</li>)}</ul>
      <p className="total"><strong>{t('shop.subtotal')}: {money(cart.subtotal)}</strong></p><p className="small muted">{t('shop.fees_at_checkout')}</p>
      <button className="btn btn-primary btn-block" onClick={() => nav('/checkout')}>{t('shop.checkout')}</button></>}
  </div>;
}
function AddressForm({ onDone }: { onDone: (id: string) => void }) {
  const { t } = useI18n(); const [v, setV] = useState({ label: '', wilaya: '', commune: '', street: '', details: '' }); const [err, setErr] = useState<unknown>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { const a = await api<any>('POST', '/shop/addresses', { label: v.label.trim(), wilaya: v.wilaya.trim(), commune: v.commune.trim(), street: v.street.trim(), ...(v.details.trim() ? { details: v.details.trim() } : {}) }); onDone(a.id); } catch (x) { setErr(x); } };
  return <form className="subform" onSubmit={submit} aria-label={t('shop.address_new')}><ErrorBox error={err} />
    <Field label={t('shop.address_label')} hint={t('shop.address_label_hint')}><input value={v.label} onChange={set('label')} required maxLength={60} /></Field>
    <Field label={t('shop.wilaya')}><input value={v.wilaya} onChange={set('wilaya')} required maxLength={80} /></Field>
    <Field label={t('shop.commune')}><input value={v.commune} onChange={set('commune')} required maxLength={80} /></Field>
    <Field label={t('shop.street')}><input value={v.street} onChange={set('street')} required maxLength={200} /></Field>
    <Field label={t('shop.address_details')}><input value={v.details} onChange={set('details')} maxLength={300} /></Field>
    <button className="btn btn-primary">{t('shop.address_save')}</button></form>;
}
function CheckoutScreen() {
  const { t } = useI18n(); const money = useMoney(); const nav = useNavigate();
  const [cart, setCart] = useState<any>(null); const [addresses, setAddresses] = useState<any[] | null>(null); const [addressId, setAddressId] = useState(''); const [adding, setAdding] = useState(false);
  const [code, setCode] = useState(''); const [quote, setQuote] = useState<any>(null); const [notes, setNotes] = useState(''); const [err, setErr] = useState<unknown>(null); const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  const loadAddresses = useCallback(async (pick?: string) => { const a = await api<any[]>('GET', '/shop/addresses'); setAddresses(a); setAddressId(pick ?? a.find(x => x.is_default)?.id ?? a[0]?.id ?? ''); }, []);
  useEffect(() => { api('GET', '/shop/cart').then(setCart).catch(setErr); loadAddresses().catch(setErr); }, [loadAddresses]);
  const check = async () => { setErr(null); setQuote(null); try { setQuote({ code: code.trim(), ...(await api<any>('POST', '/shop/coupons/check', { code: code.trim() })) }); } catch (x) { setErr(x); } };
  const place = async () => {
    setErr(null); setBusy(true);
    try { const o = await api<any>('POST', '/shop/orders', { addressId, paymentMethod: 'cod', ...(quote?.code ? { couponCode: quote.code } : {}), ...(notes.trim() ? { notes: notes.trim() } : {}) }, false, { 'idempotency-key': key }); nav(`/orders/${o.id}?placed=1`); }
    catch (x) { setErr(x); } finally { setBusy(false); }
  };
  if (!cart || !addresses) return err ? <ErrorBox error={err} /> : <Loading />;
  if (cart.items.length === 0) return <Notice>{t('shop.cart_empty')} <Link to="/">{t('shop.browse')}</Link></Notice>;
  return <div><h1>{t('shop.checkout')}</h1><ErrorBox error={err} />
    <section className="card"><h2>{t('shop.deliver_to')}</h2>
      {addresses.length === 0 && !adding && <Notice>{t('shop.no_address')}</Notice>}
      {addresses.map(a => <label key={a.id} className="check"><input type="radio" name="address" checked={addressId === a.id} onChange={() => setAddressId(a.id)} /> <strong>{a.label}</strong> · {a.street}, {a.commune}, {a.wilaya}</label>)}
      {adding ? <AddressForm onDone={async id => { setAdding(false); await loadAddresses(id); }} /> : <button className="btn btn-small" onClick={() => setAdding(true)}>{t('shop.address_new')}</button>}</section>
    <section className="card"><h2>{t('shop.coupon')}</h2><div className="row"><input aria-label={t('shop.coupon_code')} dir="ltr" value={code} onChange={e => { setCode(e.target.value); setQuote(null); }} maxLength={40} /><button className="btn btn-small" disabled={code.trim().length < 3} onClick={check}>{t('shop.coupon_check')}</button></div>
      {quote && <Notice kind="ok">{t('shop.coupon_ok', { amount: money(quote.discount) })}</Notice>}</section>
    <section className="card"><Field label={t('shop.notes')}><input value={notes} onChange={e => setNotes(e.target.value)} maxLength={500} /></Field>
      <p>{t('shop.subtotal')}: {money(cart.subtotal)}</p>{quote && <p>{t('shop.discount')}: −{money(quote.discount)}</p>}
      <p className="small muted">{t('shop.final_total_hint')}</p>
      <p><strong>{t('shop.pay_cod')}</strong></p>
      <button className="btn btn-primary btn-block" disabled={busy || !addressId} onClick={place}>{t('shop.place_order')}</button></section>
  </div>;
}

// ---------------- orders ----------------
function OrdersScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney(); const when = useWhen(); const [rows, setRows] = useState<any[] | null>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api<any[]>('GET', '/shop/orders').then(setRows).catch(setErr); }, []);
  if (err) return <ErrorBox error={err} />; if (!rows) return <Loading />;
  return <div><h1>{t('shop.nav.orders')}</h1>{rows.length === 0 ? <Notice>{t('shop.no_orders')}</Notice> : <ul className="list">{rows.map(o => <li key={o.id} data-order={o.id}><Link to={`/orders/${o.id}`} className="approval-head"><strong dir="ltr">{o.order_no}</strong><span className="badge">{fmt(o.status, enumOf('ord.st.', ORDER_ST))}</span><span>{money(o.total)}</span><span className="muted small">{when(o.created_at)}</span></Link></li>)}</ul>}</div>;
}
function OrderScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const money = useMoney(); const when = useWhen(); const { id } = useParams(); const [sp] = useSearchParams();
  const placed = sp.get('placed') === '1';
  const [o, setO] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const [why, setWhy] = useState(''); const [rating, setRating] = useState('5'); const [comment, setComment] = useState('');
  const load = useCallback(async () => { try { setO(await api('GET', `/shop/orders/${id}`)); } catch (x) { setErr(x); } }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!o) return err ? <ErrorBox error={err} /> : <Loading />;
  const cancel = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/shop/orders/${id}/transition`, { to: 'cancelled', ...(why.trim() ? { reason: why.trim() } : {}) }); setMsg(t('shop.order_cancelled')); await load(); } catch (x) { setErr(x); } };
  const review = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/shop/orders/${id}/review`, { rating: Number(rating), ...(comment.trim() ? { comment: comment.trim() } : {}) }); setMsg(t('shop.review_thanks')); await load(); } catch (x) { setErr(x); } };
  const live = !['delivered', 'completed', 'rejected', 'cancelled'].includes(o.status);
  return <div><h1 dir="ltr">{o.order_no}</h1>{placed && <Notice kind="ok">{t('shop.order_placed')}</Notice>}<ErrorBox error={err} />{msg && <Notice kind="ok">{msg}</Notice>}
    <p><span className="badge">{fmt(o.status, enumOf('ord.st.', ORDER_ST))}</span></p>
    {live && o.delivery_code && <section className="card code-card" data-code><p>{t('shop.delivery_code')}</p><p className="big-code" dir="ltr">{o.delivery_code}</p><p className="small muted">{t('shop.delivery_code_hint')}</p></section>}
    <ul className="list">{(o.items ?? []).map((i: any, n: number) => <li key={n}>{i.qty} × {i.name} · {money(i.line_total)}</li>)}</ul>
    <dl className="facts"><div><dt>{t('ord.subtotal')}</dt><dd>{money(o.subtotal)}</dd></div><div><dt>{t('ord.discount')}</dt><dd>{money(o.discount_total)}</dd></div><div><dt>{t('ord.delivery_fee')}</dt><dd>{money(o.delivery_fee)}</dd></div><div><dt>{t('ord.tax')}</dt><dd>{money(o.tax_total)}</dd></div><div><dt>{t('ord.total')}</dt><dd>{money(o.total)}</dd></div></dl>
    <p className="small">{t('shop.pay_cod')}{o.parcel?.tracking_no ? <> · {t('ord.tracking')}: <Link to={`/track/${o.parcel.tracking_no}`} dir="ltr">{o.parcel.tracking_no}</Link></> : null}</p>
    <h2>{t('ord.history')}</h2><ol className="timeline">{(o.events ?? []).map((e: any, n: number) => <li key={n}>{when(e.created_at)} · {fmt(e.to_status, enumOf('ord.st.', ORDER_ST))}{e.reason ? <span className="muted"> · {e.reason}</span> : null}</li>)}</ol>
    {o.status === 'pending' && <form className="subform" onSubmit={cancel} aria-label={t('shop.cancel_order')}><Field label={t('shop.cancel_reason')}><input value={why} onChange={e => setWhy(e.target.value)} maxLength={500} /></Field><button className="btn btn-danger">{t('shop.cancel_order')}</button><p className="small muted">{t('shop.cancel_hint')}</p></form>}
    {o.status === 'completed' && !o.review && <form className="subform" onSubmit={review} aria-label={t('shop.review')}><Field label={t('shop.rating')}><select value={rating} onChange={e => setRating(e.target.value)}>{['5', '4', '3', '2', '1'].map(r => <option key={r} value={r}>{'★'.repeat(Number(r))}</option>)}</select></Field><Field label={t('shop.review_comment')}><input value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} /></Field><button className="btn btn-primary">{t('shop.review')}</button></form>}
    {o.review && <p className="small">{t('shop.your_review')}: {'★'.repeat(o.review.rating)}</p>}
    <p><Link to={`/help?order=${o.id}`}>{t('shop.problem')}</Link></p>
  </div>;
}

// ---------------- public tracking ----------------
function TrackScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const when = useWhen(); const { no } = useParams(); const nav = useNavigate();
  const [q, setQ] = useState(no ?? ''); const [data, setData] = useState<any>(null); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { if (!no) return; setErr(null); setData(null); api('GET', `/track/${encodeURIComponent(no)}`).then(setData).catch(setErr); }, [no]);
  return <section className="card narrow"><h1>{t('shop.track.title')}</h1>
    <form className="row" onSubmit={e => { e.preventDefault(); if (q.trim()) nav(`/track/${q.trim()}`); }} role="search"><input aria-label={t('shop.track.number')} dir="ltr" value={q} onChange={e => setQ(e.target.value)} required /><button className="btn">{t('shop.track.go')}</button></form>
    <ErrorBox error={err} />
    {data && <div data-tracking><p><span className="badge">{fmt(data.status, enumOf('shop.trk.', PARCEL_ST))}</span></p><ol className="timeline">{(data.events ?? []).map((e: any, n: number) => <li key={n}>{when(e.created_at)} · {fmt(e.status, enumOf('shop.trk.', PARCEL_ST))}</li>)}</ol></div>}
    <p className="small muted">{t('shop.track.privacy')}</p></section>;
}

// ---------------- help (tickets) ----------------
/** Support requests. `base` is '/shop', '/merchant' or '/driver': each kind of account sees only its own requests. */
export function HelpScreen({ base = '/shop', ordersPath = '/shop/orders' }: { base?: string; ordersPath?: string | null }) {
  const { t } = useI18n(); const fmt = useFormat(); const when = useWhen(); const [sp] = useSearchParams(); const orderParam = sp.get('order') ?? '';
  const [rows, setRows] = useState<any[] | null>(null); const [orders, setOrders] = useState<any[]>([]); const [open, setOpen] = useState<string | null>(null);
  const [v, setV] = useState({ category: orderParam ? 'order_problem' : '', subject: '', description: '', orderId: orderParam }); const [err, setErr] = useState<unknown>(null); const [ok, setOk] = useState(false);
  const load = useCallback(async () => { try { setRows(await api('GET', `${base}/tickets`)); } catch (x) { setErr(x); } }, [base]);
  useEffect(() => { load(); if (ordersPath) api<any[]>('GET', ordersPath).then(setOrders).catch(() => setOrders([])); }, [load, ordersPath]);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV(o => ({ ...o, [k]: e.target.value }));
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); setOk(false); try { await api('POST', `${base}/tickets`, { category: v.category, subject: v.subject.trim(), description: v.description.trim(), ...(v.orderId ? { orderId: v.orderId } : {}) }); setV({ category: '', subject: '', description: '', orderId: '' }); setOk(true); await load(); } catch (x) { setErr(x); } };
  return <div><h1>{t('shop.nav.help')}</h1>
    <ChatBox base={base as '/shop' | '/merchant' | '/driver'} />
    <form className="card" onSubmit={send} aria-label={t('shop.help.new')}><h2>{t('shop.help.new')}</h2><ErrorBox error={err} />{ok && <Notice kind="ok">{t('shop.help.sent')}</Notice>}
      <Field label={t('tk.category')}><select value={v.category} onChange={set('category')} required><option value="">—</option>{opts('tk.cat.', TICKET_CAT).map(o => <option key={o.value} value={o.value}>{t(o.l)}</option>)}</select></Field>
      {ordersPath && <Field label={t('shop.help.order')}><select value={v.orderId} onChange={set('orderId')}><option value="">{t('shop.help.no_order')}</option>{orders.map(o => <option key={o.id} value={o.id}>{o.order_no}</option>)}</select></Field>}
      <Field label={t('tk.subject')}><input value={v.subject} onChange={set('subject')} required minLength={3} maxLength={150} /></Field>
      <Field label={t('shop.help.details')}><textarea rows={4} value={v.description} onChange={set('description')} required minLength={5} maxLength={3000} /></Field>
      <button className="btn btn-primary btn-block">{t('shop.help.send')}</button></form>
    <h2>{t('shop.help.mine')}</h2>{!rows ? <Loading /> : rows.length === 0 ? <p className="muted">{t('shop.help.none')}</p> : <ul className="list">{rows.map(r => <li key={r.id} data-ticket={r.id}>
      <button className="link-like approval-head" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}><strong dir="ltr">{r.ticket_no}</strong><span>{r.subject}</span><span className="badge">{fmt(r.status, enumOf('tk.st.', TICKET_ST))}</span><span className="muted small">{when(r.updated_at)}</span></button>
      {open === r.id && <TicketThread base={base} id={r.id} onChange={load} />}</li>)}</ul>}
  </div>;
}
function TicketThread({ base, id, onChange }: { base: string; id: string; onChange: () => Promise<void> }) {
  const { t } = useI18n(); const when = useWhen(); const [d, setD] = useState<any>(null); const [body, setBody] = useState(''); const [rating, setRating] = useState('5'); const [err, setErr] = useState<unknown>(null);
  const load = useCallback(async () => { try { setD(await api('GET', `${base}/tickets/${id}`)); } catch (x) { setErr(x); } }, [base, id]);
  useEffect(() => { load(); }, [load]);
  if (!d) return err ? <ErrorBox error={err} /> : <Loading />;
  const send = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `${base}/tickets/${id}/comments`, { body: body.trim() }); setBody(''); await load(); await onChange(); } catch (x) { setErr(x); } };
  const rate = async (e: FormEvent) => { e.preventDefault(); setErr(null); try { await api('POST', `/shop/tickets/${id}/rating`, { rating: Number(rating) }); await load(); } catch (x) { setErr(x); } };
  return <div className="subform"><ErrorBox error={err} /><p dir="auto">{d.description}</p>{d.resolution && <p><strong>{t('shop.help.answer')}:</strong> <span dir="auto">{d.resolution}</span></p>}
    <ol className="timeline">{(d.comments ?? []).map((c: any, n: number) => <li key={n}>{when(c.created_at)} · <span dir="auto">{c.body}</span></li>)}</ol>
    <Files purpose="ticket_attachment" entityId={id} canUpload={d.status !== 'closed'} title="files.ticket" />
    {!['resolved', 'closed'].includes(d.status) && <form className="row" onSubmit={send} aria-label={t('it.reply')}><input aria-label={t('it.reply')} value={body} onChange={e => setBody(e.target.value)} required maxLength={3000} /><button className="btn btn-small">{t('tk.send')}</button></form>}
    {base === '/shop' && d.status === 'resolved' && !d.rating && <form className="row" onSubmit={rate} aria-label={t('shop.help.rate')}><select aria-label={t('shop.rating')} value={rating} onChange={e => setRating(e.target.value)}>{['5', '4', '3', '2', '1'].map(r => <option key={r} value={r}>{'★'.repeat(Number(r))}</option>)}</select><button className="btn btn-small">{t('shop.help.rate')}</button></form>}
  </div>;
}

// ---------------- account and loyalty ----------------
function AccountScreen() {
  const { t } = useI18n(); const fmt = useFormat(); const { profile, logout } = useParty(); const when = useWhen(); const money = useMoney();
  const [addresses, setAddresses] = useState<any[] | null>(null); const [loyalty, setLoyalty] = useState<any>(null); const [err, setErr] = useState<unknown>(null); const [msg, setMsg] = useState<string | null>(null);
  const [points, setPoints] = useState(''); const [consent, setConsent] = useState<boolean | null>(null);
  const load = useCallback(async () => { try { const [a, l, me] = await Promise.all([api<any[]>('GET', '/shop/addresses'), api<any>('GET', '/shop/loyalty'), api<any>('GET', '/shop/me')]); setAddresses(a); setLoyalty(l); setConsent(!!me.marketing_consent); } catch (x) { setErr(x); } }, []);
  useEffect(() => { load(); }, [load]);
  const del = async (id: string) => { setErr(null); try { await api('DELETE', `/shop/addresses/${id}`); await load(); } catch (x) { setErr(x); } };
  const redeem = async (e: FormEvent) => { e.preventDefault(); setErr(null); setMsg(null); try { const r = await api<any>('POST', '/shop/loyalty/redeem', { points: Math.trunc(Number(points)) }); setPoints(''); setMsg(t('shop.voucher', { code: r.code, value: money(r.value) })); await load(); } catch (x) { setErr(x); } };
  const setMarketing = async (c: boolean) => { setErr(null); try { await api('PUT', '/shop/me/marketing-consent', { consent: c }); setConsent(c); } catch (x) { setErr(x); } };
  return <div><h1>{profile?.fullName}</h1><p className="muted" dir="ltr">{profile?.phone}</p><PushSwitch /><ErrorBox error={err} />{msg && <Notice kind="ok">{msg}</Notice>}
    <section className="card"><h2>{t('shop.loyalty')}</h2>{!loyalty ? <Loading /> : !loyalty.enabled && loyalty.balance === 0 ? <p className="muted">{t('shop.loyalty_off')}</p> : <>
      <p data-points><strong>{t('shop.points', { n: loyalty.balance })}</strong></p>
      {loyalty.enabled && loyalty.balance > 0 && <form className="row" onSubmit={redeem} aria-label={t('shop.redeem')}><input aria-label={t('shop.redeem_points')} type="number" min={1} max={loyalty.balance} step={1} value={points} onChange={e => setPoints(e.target.value)} required /><button className="btn btn-small">{t('shop.redeem')}</button></form>}
      <ul className="small">{(loyalty.history ?? []).slice(0, 10).map((h: any, n: number) => <li key={n}>{when(h.created_at)} · {fmt(h.kind, enumOf('shop.lk.', LOYALTY_KIND))} · {h.points > 0 ? '+' : ''}{h.points}{h.note ? ` · ${h.note}` : ''}</li>)}</ul></>}</section>
    <section className="card"><h2>{t('shop.addresses')}</h2>{!addresses ? <Loading /> : addresses.length === 0 ? <p className="muted">{t('shop.no_address')}</p> : <ul className="list">{addresses.map(a => <li key={a.id} data-address={a.id}><span><strong>{a.label}</strong> · {a.street}, {a.commune}, {a.wilaya}</span> <button className="btn btn-small btn-danger-ghost" onClick={() => del(a.id)}>{t('shop.address_delete')}</button></li>)}</ul>}</section>
    <section className="card"><h2>{t('shop.privacy')}</h2><label className="check"><input type="checkbox" checked={!!consent} disabled={consent === null} onChange={e => setMarketing(e.target.checked)} /> {t('shop.marketing')}</label><p className="small muted">{t('shop.marketing_hint')}</p></section>
    <button className="btn btn-ghost" onClick={() => logout()}>{t('common.logout')}</button>
  </div>;
}

export function ShopRoutes() {
  return <Routes>
    <Route element={<Shell />}>
      <Route path="login" element={<LoginScreen />} /><Route path="register" element={<RegisterScreen />} /><Route path="forgot" element={<ForgotPassword minLength={8} />} /><Route path="verify" element={<VerifyScreen />} />
      <Route path="track" element={<TrackScreen />} /><Route path="track/:no" element={<TrackScreen />} />
      <Route index element={<Signed><HomeScreen /></Signed>} /><Route path="m/:id" element={<Signed><MerchantScreen /></Signed>} />
      <Route path="cart" element={<Signed><CartScreen /></Signed>} /><Route path="checkout" element={<Signed><CheckoutScreen /></Signed>} />
      <Route path="orders" element={<Signed><OrdersScreen /></Signed>} /><Route path="orders/:id" element={<Signed><OrderScreen /></Signed>} />
      <Route path="help" element={<Signed><HelpScreen /></Signed>} /><Route path="account" element={<Signed><AccountScreen /></Signed>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Route>
  </Routes>;
}
export function ShopProviders({ children }: { children: ReactNode }) { return <I18nProvider><PartyAuthProvider type="customer">{children}</PartyAuthProvider></I18nProvider>; }
/** Call once before rendering: the customer app keeps its own sign-in, separate from the back office. */
export function configureShop() { configureSession({ key: 'msb.shop.refresh', persistent: true, app: 'shop' }); }
export function ShopApp() {
  return <ShopProviders><BrowserRouter basename="/shop"><ShopRoutes /></BrowserRouter></ShopProviders>;
}
