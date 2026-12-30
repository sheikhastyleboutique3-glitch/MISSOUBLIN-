import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { setup, seedUser, PW } from './helpers';
import { normalizePhone } from '../src/common/phone';
import { detectIntent, detectLanguage, extractOrderRef, redact } from '../src/modules/assistant/language';
import { t } from '../src/i18n/i18n';

describe('language and intent detection (pure)', () => {
  it.each([
    ['where is my order', 'dz', 'en'], ['où est ma commande', 'dz', 'fr'], ['وين راهو طلبي', 'ar', 'dz'], ['أين طلبي', 'ar', 'ar'],
    ['أين طلبي', 'dz', 'dz'], ['wesh rani bghit nchouf commande', 'fr', 'dz'], ['hello', 'fr', 'en'], ['12345', 'fr', 'fr'], ['bonjour merci', 'en', 'fr'],
  ])('language of "%s" (saved: %s) is %s', (text, pref, expected) => { expect(detectLanguage(text, pref as any)).toBe(expected); });

  it.each([
    ['I want to talk to an agent', 'human'], ['je veux parler à un conseiller', 'human'], ['بغيت موظف', 'human'],
    ['je veux un remboursement', 'refund'], ['أريد استرجاع فلوسي', 'refund'], ['I want my money back', 'refund'],
    ['ma commande est en retard', 'complaint'], ['الطلب وصل مكسور', 'complaint'], ['mochkil f commande', 'complaint'], ['my order is missing an item', 'complaint'],
    ['وين طلبي', 'order_status'], ['where is my order', 'order_status'], ['suivi de commande', 'order_status'],
    ['merci beaucoup', 'thanks'], ['شكرا', 'thanks'], ['bonjour', 'greeting'], ['مرحبا', 'greeting'], ['asdf qwer', 'none'],
  ])('intent of "%s" is %s', (text, expected) => { expect(detectIntent(text)).toBe(expected); });

  it('extracts order and tracking references and masks personal data for logs', () => {
    expect(extractOrderRef('please check ord-00000012 thanks')).toEqual({ orderNo: 'ORD-00000012', trackingNo: undefined });
    expect(extractOrderRef('parcel MSB-ABCDEFGH23').trackingNo).toBe('MSB-ABCDEFGH23');
    expect(redact('call 0550 12 34 56 or +213 661 23 45 67, mail me at x.y@mail.dz')).toBe('call [phone] or [phone], mail me at [email]');
  });
});

let t_: Awaited<ReturnType<typeof setup>>;
const http = () => request(t_.app.getHttpServer());
const as = (tok: string) => ({
  get: (u: string) => http().get(u).set('Authorization', `Bearer ${tok}`),
  post: (u: string, b: object = {}, h: Record<string, string> = {}) => http().post(u).set('Authorization', `Bearer ${tok}`).set(h).send(b),
  put: (u: string, b: object) => http().put(u).set('Authorization', `Bearer ${tok}`).send(b),
  patch: (u: string, b: object) => http().patch(u).set('Authorization', `Bearer ${tok}`).send(b),
});
const login = async (id: string, pw = PW) => (await http().post('/v1/auth/login').send({ identifier: id, password: pw })).body.accessToken as string;
const CH = '/v1/admin/chat', S = '/v1/admin/support';
let ceo: string, agent1: string, agent2: string, sup: string, hr: string, dispatcher: string;
let agent2Id: string, hrId: string;
let mTok: string, mId: string, product: string, seq = 0;

async function newCustomer(lang: string) {
  const phone = `055400${String(++seq).padStart(4, '0')}`;
  await http().post('/v1/shop/register').send({ phone, fullName: 'Cust' + phone, password: 'secret-pass', language: lang });
  await http().post('/v1/shop/phone/verify').send({ phone, code: t_.sms.last(normalizePhone(phone)!)!.text.match(/\d{6}/)![0] });
  const tok = await login(phone, 'secret-pass');
  const addressId = (await as(tok).post('/v1/shop/addresses', { label: 'H', wilaya: 'Alger', commune: 'X', street: 's' })).body.id;
  return { tok, addressId, id: (await as(tok).get('/v1/shop/me')).body.id as string, phone };
}
type Cust = Awaited<ReturnType<typeof newCustomer>>;
async function order(c: Cust, done = false) {
  await as(c.tok).put('/v1/shop/cart/items', { productId: product, qty: 2 });
  const o = await as(c.tok).post('/v1/shop/orders', { addressId: c.addressId, paymentMethod: 'cod' }, { 'Idempotency-Key': `chat-${++seq}-${Date.now()}` });
  expect(o.status).toBe(201);
  if (done) { await t_.db.query(`update orders set status='completed' where id=$1`, [o.body.id]); await t_.db.query(`update payments set status='collected' where order_id=$1`, [o.body.id]); }
  const no = (await t_.db.query('select order_no from orders where id=$1', [o.body.id])).rows[0].order_no as string;
  return { id: o.body.id as string, no };
}
const chatBase = (type: 'shop' | 'merchant' | 'driver') => `/v1/${type}/chat`;
async function startChat(tok: string, type: 'shop' | 'merchant' | 'driver' = 'shop') { const r = await as(tok).post(chatBase(type)); expect(r.status).toBe(201); return r.body.id as string; }
async function say(tok: string, id: string, body: string, type: 'shop' | 'merchant' | 'driver' = 'shop') { const r = await as(tok).post(`${chatBase(type)}/${id}/messages`, { body }); expect(r.status).toBe(201); return r.body as { sender_type: string; body: string }[]; }
const botText = (r: { sender_type: string; body: string }[]) => r.find(m => m.sender_type === 'bot')?.body ?? '';
const status = async (id: string) => (await t_.db.query('select status from conversations where id=$1', [id])).rows[0].status as string;

beforeAll(async () => {
  t_ = await setup();
  ceo = await login('ceo@test.dz');
  await seedUser(t_.db, t_.boot, 'agent1@test.dz', 'support_agent'); agent1 = await login('agent1@test.dz');
  agent2Id = await seedUser(t_.db, t_.boot, 'agent2@test.dz', 'support_agent'); agent2 = await login('agent2@test.dz');
  await seedUser(t_.db, t_.boot, 'sup@test.dz', 'support_supervisor'); sup = await login('sup@test.dz');
  hrId = await seedUser(t_.db, t_.boot, 'hr@test.dz', 'hr'); hr = await login('hr@test.dz');
  await seedUser(t_.db, t_.boot, 'disp@test.dz', 'dispatcher'); dispatcher = await login('disp@test.dz');
  await as(ceo).post('/v1/admin/categories', { code: 'restaurants', names: { dz: 'm', ar: 'm', fr: 'm', en: 'm' } });
  const m = await http().post('/v1/merchant/register').send({ businessName: 'Shop', ownerName: 'Owner', email: 'sh@m.dz', phone: '0661333333', password: PW, categoryCode: 'restaurants' });
  mId = m.body.id; mTok = await login('sh@m.dz');
  await as(ceo).post(`/v1/admin/merchants/${mId}/decision`, { status: 'approved', reason: 'ok ok' });
  await as(mTok).post('/v1/merchant/branches', { name: 'B', wilaya: 'Alger', commune: 'H', street: 's' });
  product = (await as(mTok).post('/v1/merchant/products', { name: 'Item', basePrice: 600 })).body.id;
  // Help articles are test fixtures: the assistant may only repeat what the company has published.
  const kb = (language: string, title: string, body: string, keywords: string) => as(sup).post(`${S}/kb`, { language, title, body, keywords });
  await kb('en', 'Changing your delivery address', 'Add the new address in your profile before you place the order. An order that is already placed keeps its address.', 'address change delivery');
  await kb('fr', "Modifier l'adresse de livraison", "Ajoutez la nouvelle adresse dans votre profil avant de commander. Une commande déjà passée garde son adresse.", 'adresse livraison modifier');
  await kb('dz', 'كيفاش نبدل عنوان التوصيل', 'زيد العنوان الجديد في البروفايل قبل ما تطلب. الطلب لي تدار ما يتبدلش عنوانه.', 'عنوان توصيل تبديل');
});
afterAll(async () => { await t_.app.close(); });

describe('support assistant', () => {
  let alice: Cust, bob: Cust, cara: Cust, dina: Cust;
  beforeAll(async () => { alice = await newCustomer('dz'); bob = await newCustomer('fr'); cara = await newCustomer('en'); dina = await newCustomer('ar'); });

  it('starts with a greeting, reuses the open conversation, and keeps conversations private', async () => {
    const id = await startChat(alice.tok);
    expect((await as(alice.tok).post(chatBase('shop'))).body.id).toBe(id);
    const m = (await as(alice.tok).get(`${chatBase('shop')}/${id}/messages`)).body.messages;
    expect(m).toHaveLength(1); expect(m[0]).toMatchObject({ sender_type: 'bot', body: t('assistant.greeting', 'dz') });
    expect((await as(bob.tok).get(`${chatBase('shop')}/${id}/messages`)).status).toBe(404);
    expect((await as(bob.tok).post(`${chatBase('shop')}/${id}/messages`, { body: 'hi' })).status).toBe(404);
    expect((await as(mTok).post('/v1/shop/chat')).body.code).toBe('wrong_account_type');
  });

  it('reports order status from real data, in the language the customer writes in, never inventing a delivery time', async () => {
    const o = await order(alice); const id = await startChat(alice.tok);
    const r1 = botText(await say(alice.tok, id, 'وين طلبي'));
    expect(r1).toContain(o.no); expect(r1).toContain('في انتظار قبول الحانوت'); expect(r1).toContain(t('assistant.no_eta', 'dz'));
    await as(mTok).post(`/v1/merchant/orders/${o.id}/transition`, { to: 'accepted' });
    const tn = (await t_.db.query('select tracking_no from parcels where order_id=$1', [o.id])).rows[0].tracking_no;
    const r2 = botText(await say(alice.tok, id, `where is ${o.no}`)); // she switches to English: the reply follows
    expect(r2).toBe(`${t('assistant.order_status', 'en', { order: o.no, status: t('order.status.accepted', 'en') })} ${t('assistant.tracking', 'en', { tracking: tn })} ${t('assistant.no_eta', 'en')}`);
    const bo = await order(bob); const bid = await startChat(bob.tok);
    expect(botText(await say(bob.tok, bid, 'où est ma commande'))).toBe(`${t('assistant.order_status', 'fr', { order: bo.no, status: t('order.status.pending', 'fr') })} ${t('assistant.no_eta', 'fr')}`);
    const cid = await startChat(cara.tok);
    expect(botText(await say(cara.tok, cid, 'where is my order'))).toBe(t('assistant.no_orders', 'en'));
  });

  it("does not reveal other customers' orders: a foreign reference looks exactly like an unknown one", async () => {
    const bo = (await t_.db.query(`select order_no from orders where customer_id=$1 limit 1`, [bob.id])).rows[0].order_no;
    const id = (await as(alice.tok).post(chatBase('shop'))).body.id;
    const foreign = botText(await say(alice.tok, id, `where is ${bo}`));
    const unknown = botText(await say(alice.tok, id, 'where is ORD-99999999'));
    expect(foreign).toBe(unknown); expect(foreign).toBe(t('assistant.order_not_found', 'en')); expect(foreign).not.toContain(bo);
  });

  it('answers questions only from published help articles, in the question\'s language', async () => {
    const id = await startChat(cara.tok); // cara's chat already exists: reused
    const en = botText(await say(cara.tok, id, 'How can I change my delivery address?'));
    expect(en).toBe(`${t('assistant.faq_intro', 'en', { title: 'Changing your delivery address' })}\nAdd the new address in your profile before you place the order. An order that is already placed keeps its address.`);
    const fr = botText(await say(cara.tok, id, "Comment modifier l'adresse de livraison ?"));
    expect(fr).toContain("Modifier l'adresse de livraison");
    expect(botText(await say(cara.tok, id, 'بغيت نبدل عنوان التوصيل'))).toContain('كيفاش نبدل عنوان التوصيل');
    expect((await as(cara.tok).get('/v1/shop/help?q=delivery%20address')).body[0].title).toBe('Changing your delivery address');
  });

  it('with no reliable answer it says so once, then hands over to a person', async () => {
    const eve = await newCustomer('en'); const id = await startChat(eve.tok);
    expect(botText(await say(eve.tok, id, 'What is the capital of Mongolia?'))).toBe(t('assistant.no_answer_retry', 'en'));
    expect(await status(id)).toBe('bot');
    const r = await say(eve.tok, id, 'Do you sell tractors in Mongolia?');
    expect(botText(r)).toBe(t('assistant.handoff', 'en')); expect(await status(id)).toBe('waiting_agent');
    expect((await say(eve.tok, id, 'hello? anyone?')).map(m => m.sender_type)).toEqual(['requester']); // the bot stays quiet once a person is needed
  });

  it('collects missing details, then opens a ticket linked to the order and the chat; it never decides a refund', async () => {
    const o = await order(dina); const id = await startChat(dina.tok);
    expect(botText(await say(dina.tok, id, 'لدي مشكلة في طلبي'))).toBe(t('assistant.ask_order', 'ar'));   // standard Arabic in, standard Arabic out
    expect(botText(await say(dina.tok, id, o.no))).toBe(t('assistant.ask_description', 'ar'));
    const done = botText(await say(dina.tok, id, 'وصل الطلب ناقص'));
    const tk = (await t_.db.query(`select id, ticket_no, category, order_id, requester_id, description from tickets where requester_id=$1`, [dina.id])).rows[0];
    expect(done).toBe(t('assistant.ticket_created', 'ar', { ticket: tk.ticket_no }));
    expect(tk).toMatchObject({ category: 'order_problem', order_id: o.id, description: 'وصل الطلب ناقص' });
    const c = (await t_.db.query('select status, ticket_id from conversations where id=$1', [id])).rows[0];
    expect(c).toEqual({ status: 'waiting_agent', ticket_id: tk.id });

    const fid = await startChat(bob.tok);
    const bo = (await t_.db.query(`select order_no from orders where customer_id=$1 limit 1`, [bob.id])).rows[0].order_no;
    const r = botText(await say(bob.tok, fid, `Je veux un remboursement pour ${bo} car il manque un article dans la commande`));
    expect(r).toContain(t('assistant.refund_note', 'fr')); expect(r).toContain('TCK-');
    expect((await t_.db.query(`select category from tickets where requester_id=$1`, [bob.id])).rows[0].category).toBe('refund');
    expect((await t_.db.query('select count(*)::int as n from refund_requests')).rows[0].n).toBe(0); // the assistant opens requests for people; it does not decide money
  });

  it('a request for a person goes straight to the queue', async () => {
    const f = await newCustomer('en'); const id = await startChat(f.tok);
    expect(botText(await say(f.tok, id, 'I want to talk to an agent'))).toBe(t('assistant.handoff', 'en'));
    expect(await status(id)).toBe('waiting_agent');
    const g = await newCustomer('en'); const gid = await startChat(g.tok);
    expect((await as(g.tok).post(`${chatBase('shop')}/${gid}/human`)).body.status).toBe('waiting_agent');
  });

  it('every assistant turn is logged with personal data masked, and the log cannot be edited', async () => {
    const h = await newCustomer('en'); const id = await startChat(h.tok);
    await say(h.tok, id, 'my phone is 0550123456 and my email is a@b.dz, where is my order');
    const row = (await t_.db.query(`select adapter, intent, input_redacted, tools from ai_interactions where conversation_id=$1`, [id])).rows[0];
    expect(row.adapter).toBe('rules'); expect(row.intent).toBe('order_status');
    expect(row.input_redacted).toBe('my phone is [phone] and my email is [email], where is my order');
    expect(row.tools).toContain('latestOrder');
    await expect(t_.db.query(`update ai_interactions set output='x'`)).rejects.toThrow(/append-only/);
  });
});

describe('agents working conversations', () => {
  let user: Cust, id: string;
  beforeAll(async () => {
    user = await newCustomer('fr'); id = await startChat(user.tok);
    await as(user.tok).post(`${chatBase('shop')}/${id}/human`);
    await say(user.tok, id, 'Bonjour, besoin d\'aide avec ma livraison');
  });
  it('shows waiting conversations with unread counts to agents only', async () => {
    const q = (await as(agent1).get(`${CH}/queue?status=waiting_agent`)).body;
    const c = q.find((x: any) => x.id === id);
    expect(c).toMatchObject({ unread: 1, queue: 'support' }); expect(c.last_message).toContain('besoin d');
    expect((await as(hr).get(`${CH}/queue`)).status).toBe(403);
    expect((await as(user.tok).get(`${CH}/queue`)).body.code).toBe('wrong_account_type');
  });
  it('needs a claim first, one agent at a time', async () => {
    expect((await as(agent1).post(`${CH}/${id}/messages`, { body: 'Hello' })).body.code).toBe('claim_first');
    expect((await as(agent1).post(`${CH}/${id}/claim`)).body.status).toBe('with_agent');
    expect((await as(agent2).post(`${CH}/${id}/claim`)).body.code).toBe('chat_taken');
    expect((await as(agent2).post(`${CH}/${id}/messages`, { body: 'Hello' })).body.code).toBe('chat_not_yours');
    const sys = (await as(user.tok).get(`${chatBase('shop')}/${id}/messages`)).body.messages.filter((m: any) => m.sender_type === 'system');
    expect(sys[0].body).toBe(t('chat.agent_joined', 'fr')); // system messages use the customer's language
  });
  it('internal notes stay internal; read receipts and polling work both ways', async () => {
    const sent = await as(agent1).post(`${CH}/${id}/messages`, { body: 'Bonjour, je regarde votre livraison.' });
    const note = await as(agent1).post(`${CH}/${id}/messages`, { body: 'Client semble pressé', internal: true });
    expect(sent.status).toBe(201); expect(note.body.internal).toBe(true);
    const visible = (await as(user.tok).get(`${chatBase('shop')}/${id}/messages`)).body;
    expect(visible.messages.map((m: any) => m.body)).not.toContain('Client semble pressé');
    expect(visible.messages.some((m: any) => m.body.startsWith('Bonjour, je regarde'))).toBe(true);
    // the agent has read the customer's earlier message; the customer has now read the agent's reply
    const staff = (await as(agent1).get(`${CH}/${id}/messages`)).body;
    expect(staff.messages.some((m: any) => m.internal)).toBe(true);
    expect(staff.requesterReadUpTo).toBeGreaterThan(0);
    expect(staff).toMatchObject({ status: 'with_agent', assigneeId: expect.any(String), priority: expect.any(String) }); // the screens follow the state from here
    const again = (await as(user.tok).get(`${chatBase('shop')}/${id}/messages`)).body; expect(again.agentReadUpTo).toBeGreaterThan(0);
    expect(again.status).toBe('with_agent'); expect(again.assigneeId).toBeUndefined(); // the customer is not told who the agent is
    const last = visible.messages.at(-1).id;
    expect((await as(user.tok).get(`${chatBase('shop')}/${id}/messages?after=${last}`)).body.messages).toEqual([]);
    await expect(t_.db.query(`update chat_messages set body='edited'`)).rejects.toThrow(/append-only/);
    await expect(t_.db.query(`insert into chat_messages(conversation_id,sender_type,body,internal) values ($1,'requester','x',true)`, [id])).rejects.toThrow(/internal_only_agent/);
  });
  it('can be transferred only by someone allowed to assign, and only to a support agent', async () => {
    expect((await as(agent1).post(`${CH}/${id}/transfer`, { assigneeId: agent2Id, reason: 'shift change' })).status).toBe(403);
    expect((await as(sup).post(`${CH}/${id}/transfer`, { assigneeId: hrId, reason: 'wrong person' })).body.code).toBe('assignee_not_agent');
    expect((await as(sup).post(`${CH}/${id}/transfer`, { assigneeId: agent2Id, reason: 'shift change' })).status).toBe(200);
    expect((await as(agent2).post(`${CH}/${id}/messages`, { body: 'Je prends le relais.' })).status).toBe(201);
    expect((await as(agent1).post(`${CH}/${id}/messages`, { body: 'still me' })).body.code).toBe('chat_not_yours');
  });
  it('a ticket can be opened from the chat once, and is linked', async () => {
    const r = await as(agent2).post(`${CH}/${id}/ticket`, { category: 'delivery_delay', subject: 'Late delivery' });
    expect(r.status).toBe(201); expect(r.body.ticketNo).toMatch(/^TCK-/);
    expect((await t_.db.query('select channel, requester_id from tickets where id=$1', [r.body.ticketId])).rows[0]).toEqual({ channel: 'chat', requester_id: user.id });
    expect((await as(agent2).post(`${CH}/${id}/ticket`, { category: 'delivery_delay' })).body.code).toBe('chat_has_ticket');
  });
  it('escalation puts it back in the queue as urgent; only a supervisor can take it', async () => {
    expect((await as(agent2).post(`${CH}/${id}/escalate`, { reason: '' })).status).toBe(400);
    const e = await as(agent2).post(`${CH}/${id}/escalate`, { reason: 'Customer threatens to cancel the subscription' });
    expect(e.body).toMatchObject({ priority: 'urgent', status: 'waiting_agent' });
    expect((await as(agent1).post(`${CH}/${id}/claim`)).body.code).toBe('supervisor_only');
    expect((await as(sup).post(`${CH}/${id}/claim`)).body.status).toBe('with_agent');
    expect((await as(sup).get(`${CH}/queue`)).body[0].id).toBe(id); // urgent first
  });
  it('closing ends the conversation, tells the customer, and allows one rating', async () => {
    expect((await as(sup).post(`${CH}/${id}/close`, { outcome: 'resolved', note: 'Courier contacted' })).body.status).toBe('closed');
    expect((await as(user.tok).post(`${chatBase('shop')}/${id}/messages`, { body: 'one more thing' })).body.code).toBe('chat_closed');
    expect((await as(agent2).post(`${CH}/${id}/messages`, { body: 'x' })).body.code).toBe('chat_closed');
    const afterClose = (await as(user.tok).get(`${chatBase('shop')}/${id}/messages`)).body;
    expect(afterClose.messages.at(-1).body).toBe(t('chat.closed', 'fr')); expect(afterClose.status).toBe('closed'); // the app switches to the rating form
    expect((await as(user.tok).post(`${chatBase('shop')}/${id}/rating`, { rating: 5 })).status).toBe(201);
    expect((await as(user.tok).post(`${chatBase('shop')}/${id}/rating`, { rating: 4 })).body.code).toBe('already_rated');
    const fresh = await startChat(user.tok); expect(fresh).not.toBe(id); // a new conversation can start
  });
  it('agents can search conversation text; wildcards are literal', async () => {
    expect((await as(agent1).get(`${CH}/search?q=livraison`)).body.length).toBeGreaterThan(0);
    expect((await as(agent1).get(`${CH}/search?q=${encodeURIComponent('%')}`)).body).toEqual([]);
    expect((await as(hr).get(`${CH}/search?q=x`)).status).toBe(403);
  });
});

describe('merchant and driver chats', () => {
  it('merchants chat with support, drivers with dispatch; each queue is visible only to the right staff; no assistant replies', async () => {
    const mid = await startChat(mTok, 'merchant');
    expect((await say(mTok, mid, 'My settlement looks wrong', 'merchant')).map(m => m.sender_type)).toEqual(['requester']);
    await http().post('/v1/driver/register').send({ fullName: 'Driver Two', phone: '0662999999', password: PW, vehicleType: 'motorcycle' });
    const dt = await login('0662999999'); const did = await startChat(dt, 'driver');
    await say(dt, did, 'Customer is not answering', 'driver');
    const support = (await as(agent1).get(`${CH}/queue`)).body.map((x: any) => x.id);
    expect(support).toContain(mid); expect(support).not.toContain(did);
    expect((await as(agent1).post(`${CH}/${did}/claim`)).status).toBe(403);
    expect((await as(agent1).get(`${CH}/${did}/messages`)).status).toBe(403);
    const disp = (await as(dispatcher).get(`${CH}/queue`)).body.map((x: any) => x.id);
    expect(disp).toEqual([did]);
    expect((await as(dispatcher).post(`${CH}/${did}/claim`)).body.status).toBe('with_agent');
    expect((await as(dispatcher).post(`${CH}/${did}/messages`, { body: 'Call the customer, then mark failed.' })).status).toBe(201);
    expect((await as(dt).get(`/v1/driver/chat/${did}/messages`)).body.messages.some((m: any) => m.sender_type === 'agent')).toBe(true);
    expect((await as(mTok).get(`/v1/merchant/chat/${did}/messages`)).status).toBe(404);
  });
});

describe('calls and callbacks', () => {
  it('logs calls (matched to the customer by phone), and does not record audio', async () => {
    const k = await newCustomer('dz');
    const c = await as(agent1).post(`${S}/calls`, { direction: 'inbound', phone: k.phone, outcome: 'resolved', durationSec: 180, notes: 'Explained the delay' });
    expect(c.status).toBe(201); expect(c.body.customer_id).toBe(k.id);
    expect((await as(agent1).post(`${S}/calls`, { direction: 'inbound', phone: '123', outcome: 'answered' })).status).toBe(400);
    expect((await as(agent1).post(`${S}/calls`, { direction: 'inbound', phone: k.phone, outcome: 'answered', ticketId: '00000000-0000-0000-0000-000000000000' })).status).toBe(404);
    expect((await as(hr).post(`${S}/calls`, { direction: 'inbound', phone: k.phone, outcome: 'answered' })).status).toBe(403);
    const cols = (await t_.db.query(`select column_name from information_schema.columns where table_name='call_logs'`)).rows.map((r: any) => r.column_name);
    expect(cols.some((x: string) => /record|audio|recording/.test(x))).toBe(false);
  });
  it('callback requests: overdue list, assignment rules, completion by assignee or supervisor', async () => {
    const past = new Date(Date.now() - 3600_000).toISOString();
    const cb = await as(agent1).post(`${S}/callbacks`, { phone: '0550999000', dueAt: past, assignedTo: agent2Id, notes: 'Call after 5pm' });
    expect(cb.status).toBe(201);
    expect((await as(agent1).post(`${S}/callbacks`, { phone: '0550999000', dueAt: past, assignedTo: hrId })).body.code).toBe('assignee_not_agent');
    expect((await as(agent2).get(`${S}/callbacks?mine=true`)).body.map((x: any) => [x.id, x.overdue])).toEqual([[cb.body.id, true]]);
    expect((await as(agent1).post(`${S}/callbacks/${cb.body.id}/done`)).status).toBe(404);
    expect((await as(sup).post(`${S}/callbacks/${cb.body.id}/done`, { notes: 'Reached customer' })).body.status).toBe('done');
    expect((await as(agent2).get(`${S}/callbacks`)).body).toEqual([]);
  });
});

describe('Scenario D: customer complaint, end to end', () => {
  it('chat -> assistant -> human escalation -> ticket -> order history -> approved resolution -> update -> close -> satisfaction -> metrics', async () => {
    const z = await newCustomer('dz'); const o = await order(z, true);                                   // customer with a paid order
    const id = await startChat(z.tok);                                                                    // 1. opens chat
    const r = await say(z.tok, id, `الطلب ${o.no} وصل مكسور وبغيت نسترجع فلوسي`);                          // 2. assistant answers
    expect(botText(r)).toContain('TCK-'); expect(botText(r)).toContain(t('assistant.refund_note', 'dz'));
    expect(await status(id)).toBe('waiting_agent');                                                       // 3. human receives the escalation
    const ticketId = (await t_.db.query('select ticket_id from conversations where id=$1', [id])).rows[0].ticket_id as string; // 4. ticket exists
    expect((await as(agent1).post(`${CH}/${id}/claim`)).status).toBe(200);
    expect((await as(agent1).post(`${S}/tickets/${ticketId}/claim`)).status).toBe(200);
    const detail = (await as(agent1).get(`${S}/tickets/${ticketId}`)).body;                               // 5. reviews order history
    expect(detail.order).toMatchObject({ order_no: o.no, status: 'completed', payment_status: 'collected' });
    expect((await as(agent1).post(`${CH}/${id}/messages`, { body: 'سمحلنا، راني نراجع الطلب تاعك.' })).status).toBe(201);
    const rf = await as(agent1).post(`${S}/tickets/${ticketId}/refund`, { amount: 600, reason: 'Item arrived broken' });
    expect(rf.status).toBe(201);
    expect((await as(sup).post(`/v1/approvals/${rf.body.approvalId}/decision`, { decision: 'approved', comment: 'photo seen' })).body.status).toBe('approved'); // 6. authorized resolution
    const n = (await as(z.tok).get('/v1/notifications')).body.find((x: any) => x.kind === 'refund_approved'); // 7. customer update, in Darija
    expect(n.text).toContain('600.00'); expect(n.text).toMatch(/^تمت الموافقة على استرجاع/);
    expect((await as(agent1).post(`${S}/tickets/${ticketId}/status`, { status: 'resolved', note: 'Refund approved, customer informed' })).body.status).toBe('resolved');
    expect((await as(sup).post(`${S}/tickets/${ticketId}/status`, { status: 'closed' })).body.status).toBe('closed'); // 8. ticket closed
    expect((await as(agent1).post(`${CH}/${id}/close`, { outcome: 'resolved' })).body.status).toBe('closed');
    expect((await as(z.tok).post(`/v1/shop/tickets/${ticketId}/rating`, { rating: 5, comment: 'شكرا' })).status).toBe(201); // 9. satisfaction
    expect((await as(z.tok).post(`${chatBase('shop')}/${id}/rating`, { rating: 5 })).status).toBe(201);
    const m = (await as(sup).get(`${S}/metrics`)).body;                                                   // 10. metrics update
    expect(m.satisfaction.responses).toBeGreaterThanOrEqual(1); expect(m.byStatus.find((x: any) => x.status === 'closed').n).toBeGreaterThanOrEqual(1);
    expect(m.avg_first_response_min).toBeGreaterThanOrEqual(0);
    expect((await t_.db.query(`select status from payments where order_id=$1`, [o.id])).rows[0].status).toBe('collected'); // no money moved: payout is finance's job
  });
});
