import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { Locale, t } from '../../i18n/i18n';
import { ASSISTANT, AssistantPort, AssistantTools, OrderInfo } from '../assistant/assistant.port';
import { redact } from '../assistant/language';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { KbService } from './kb.service';
import { TicketsService } from './tickets.service';

type Conv = any;
const PERMS = {
  support: { read: 'support.read', work: 'support.work', assign: 'support.assign', supervise: 'support.supervise' },
  dispatch: { read: 'dispatch.read', work: 'dispatch.manage', assign: 'dispatch.manage', supervise: 'dispatch.manage' },
} as const;
type Queue = keyof typeof PERMS;

@Injectable()
export class ChatService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService,
    private readonly tickets: TicketsService, private readonly kb: KbService, @Inject(ASSISTANT) private readonly assistant: AssistantPort) {}

  private async sys(q: Queryable, convId: string, key: string, lang: string) {
    await q.query(`insert into chat_messages(conversation_id,sender_type,body) values ($1,'system',$2)`, [convId, t(key, lang)]);
  }
  private async touch(q: Queryable, id: string) { await q.query('update conversations set last_message_at=now() where id=$1', [id]); }

  // ================= requester side (customer, merchant, driver) =================
  async start(u: AuthUser) {
    if (!['customer', 'merchant', 'driver'].includes(u.type)) throw new ForbiddenException({ code: 'wrong_account_type' });
    return this.db.tx(async q => {
      const open = (await q.query(`select * from conversations where requester_id=$1 and status <> 'closed'`, [u.id])).rows[0];
      if (open) return open;
      const bot = u.type === 'customer';
      const c = (await q.query(
        `insert into conversations(company_id,requester_id,requester_type,queue,status,language) values ($1,$2,$3,$4,$5,$6) returning *`,
        [u.companyId, u.id, u.type, u.type === 'driver' ? 'dispatch' : 'support', bot ? 'bot' : 'waiting_agent', u.language])).rows[0];
      if (bot) await q.query(`insert into chat_messages(conversation_id,sender_type,body) values ($1,'bot',$2)`, [c.id, t('assistant.greeting', u.language)]);
      else await this.sys(q, c.id, 'chat.queue_notice', u.language);
      return c;
    });
  }

  private async ownConv(q: Queryable, u: AuthUser, id: string, lock = false): Promise<Conv> {
    const c = (await q.query(`select * from conversations where id=$1 and requester_id=$2 ${lock ? 'for update' : ''}`, [id, u.id])).rows[0];
    if (!c) throw new NotFoundException({ code: 'conversation_not_found' });
    return c;
  }

  private toolsFor(u: AuthUser, created: { ticketId?: string }): AssistantTools {
    const info = (r: any): OrderInfo | null => r ? { id: r.id, orderNo: r.order_no, status: r.status, trackingNo: r.tracking_no } : null;
    const base = `select o.id, o.order_no, o.status, p.tracking_no from orders o left join parcels p on p.order_id=o.id where o.customer_id=$1`; // always the customer's own orders
    return {
      orderByRef: async ref => info((await this.db.query(`${base} and (o.order_no=$2 or p.tracking_no=$3) limit 1`, [u.id, ref.orderNo ?? '', ref.trackingNo ?? ''])).rows[0]),
      latestOrder: async () => info((await this.db.query(`${base} order by o.created_at desc limit 1`, [u.id])).rows[0]),
      createTicket: async d => { const tk = await this.tickets.createOwn(u, { category: d.category, subject: d.description.slice(0, 80), description: d.description, orderId: d.orderId }); created.ticketId = tk.id; return { ticketNo: tk.ticket_no }; },
      searchKb: async (query, lang) => (await this.kb.search(u.companyId, query, lang as Locale))[0] ?? null,
    };
  }

  async post(u: AuthUser, id: string, body: string) {
    const c0 = await this.ownConv(this.db, u, id);
    if (c0.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
    const created: { ticketId?: string } = {};
    const tools = this.toolsFor(u, created);
    // The assistant runs outside the write transaction: its tools open their own transactions (ticket creation).
    let reply: Awaited<ReturnType<AssistantPort['reply']>> | null = null;
    if (c0.status === 'bot' && u.type === 'customer') reply = await this.assistant.reply({ text: body, preferredLanguage: u.language as Locale, context: c0.context, tools });
    return this.db.tx(async q => {
      const c = await this.ownConv(q, u, id, true);
      if (c.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
      const m = (await q.query(`insert into chat_messages(conversation_id,sender_type,sender_id,body) values ($1,'requester',$2,$3) returning id, sender_type, body, created_at`, [id, u.id, body])).rows[0];
      const out: any[] = [m];
      if (reply && c.status === 'bot') {
        const b = (await q.query(`insert into chat_messages(conversation_id,sender_type,body) values ($1,'bot',$2) returning id, sender_type, body, created_at`, [id, reply.text])).rows[0];
        out.push(b);
        await q.query(`insert into ai_interactions(company_id,user_id,conversation_id,adapter,intent,input_redacted,output,tools) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [u.companyId, u.id, id, this.assistant.name, reply.intent, redact(body), redact(reply.text), JSON.stringify(reply.tools)]);
        await q.query(`update conversations set context=$2, language=$3, status=$4 where id=$1`, [id, JSON.stringify(reply.context), reply.language, reply.handoff ? 'waiting_agent' : 'bot']);
      }
      if (created.ticketId) await q.query('update conversations set ticket_id=$2 where id=$1 and ticket_id is null', [id, created.ticketId]);
      await this.touch(q, id);
      return out;
    });
  }

  async messages(u: AuthUser, id: string, after = 0) {
    const c = await this.ownConv(this.db, u, id);
    const rows = (await this.db.query(`select id, sender_type, body, created_at from chat_messages where conversation_id=$1 and not internal and id > $2 order by id`, [id, after])).rows;
    if (rows.length) await this.db.query(`insert into chat_reads(conversation_id,reader,last_read_id) values ($1,'requester',$2) on conflict (conversation_id,reader) do update set last_read_id=greatest(chat_reads.last_read_id, excluded.last_read_id), updated_at=now()`, [id, rows[rows.length - 1].id]);
    const staffRead = (await this.db.query(`select last_read_id from chat_reads where conversation_id=$1 and reader='staff'`, [id])).rows[0]?.last_read_id ?? 0;
    return { messages: rows, agentReadUpTo: Number(staffRead), status: c.status as string };
  }

  async requestHuman(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const c = await this.ownConv(q, u, id, true);
      if (c.status !== 'bot') return { status: c.status };
      await q.query(`update conversations set status='waiting_agent' where id=$1`, [id]);
      await q.query(`insert into chat_messages(conversation_id,sender_type,body) values ($1,'bot',$2)`, [id, t('assistant.handoff', c.language)]);
      await this.touch(q, id);
      return { status: 'waiting_agent' };
    });
  }

  async closeOwn(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const c = await this.ownConv(q, u, id, true);
      if (c.status === 'closed') return { status: 'closed' };
      await q.query(`update conversations set status='closed', outcome='closed_by_requester', closed_at=now() where id=$1`, [id]);
      await this.sys(q, id, 'chat.closed', c.language);
      return { status: 'closed' };
    });
  }

  async rate(u: AuthUser, id: string, rating: number, comment?: string) {
    const c = await this.ownConv(this.db, u, id);
    if (c.status !== 'closed') throw new ConflictException({ code: 'chat_not_closed' });
    try { await this.db.query('insert into chat_satisfaction(conversation_id,rating,comment) values ($1,$2,$3)', [id, rating, comment ?? null]); }
    catch (e: any) { if (e.code === '23505' || String(e.message).includes('duplicate') || String(e.message).includes('unique')) throw new ConflictException({ code: 'already_rated' }); throw e; }
    return { ok: true };
  }

  // ================= agent side =================
  private async queuesFor(u: AuthUser, action: 'read' | 'work' | 'assign' | 'supervise'): Promise<Queue[]> {
    const out: Queue[] = [];
    for (const qn of Object.keys(PERMS) as Queue[]) if ((await this.authz.scopeFor(u.id, PERMS[qn][action])).company) out.push(qn);
    return out;
  }

  private async staffConv(q: Queryable, u: AuthUser, id: string, action: 'read' | 'work' | 'assign' | 'supervise', lock = false): Promise<Conv> {
    const c = (await q.query(`select * from conversations where id=$1 and company_id=$2 ${lock ? 'for update' : ''}`, [id, u.companyId])).rows[0];
    if (!c) throw new NotFoundException({ code: 'conversation_not_found' });
    await this.authz.assert(u.id, PERMS[c.queue as Queue][action], {}, q);
    return c;
  }

  private async mayReply(q: Queryable, u: AuthUser, c: Conv) {
    await this.authz.assert(u.id, PERMS[c.queue as Queue].work, {}, q);
    if (c.assignee_id !== u.id && !(await this.authz.scopeFor(u.id, PERMS[c.queue as Queue].supervise, q)).company) throw new ForbiddenException({ code: c.assignee_id ? 'chat_not_yours' : 'claim_first' });
  }

  async queue(u: AuthUser, f: { status?: string; mine?: boolean }) {
    const queues = await this.queuesFor(u, 'read');
    if (!queues.length) throw new ForbiddenException({ code: 'permission_denied', permission: 'support.read' });
    return (await this.db.query(
      `select c.id, c.queue, c.status, c.priority, c.requester_type, c.assignee_id, c.language, c.ticket_id, c.last_message_at, c.created_at,
              (select count(*)::int from chat_messages m where m.conversation_id=c.id and m.sender_type='requester' and m.id > coalesce((select last_read_id from chat_reads r where r.conversation_id=c.id and r.reader='staff'),0)) as unread,
              (select body from chat_messages m where m.conversation_id=c.id and not m.internal order by id desc limit 1) as last_message
         from conversations c where c.company_id=$1 and c.queue = any($2::text[]) and c.status <> 'bot' and ($3::text is null or c.status=$3) and (not $4::boolean or c.assignee_id=$5)
        order by case c.priority when 'urgent' then 0 when 'high' then 1 else 2 end, c.last_message_at limit 200`,
      [u.companyId, queues, f.status ?? null, !!f.mine, u.id])).rows;
  }

  async claim(u: AuthUser, id: string) {
    return this.db.tx(async q => {
      const c = await this.staffConv(q, u, id, 'work', true);
      if (c.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
      if (c.assignee_id && c.assignee_id !== u.id) throw new ConflictException({ code: 'chat_taken' });
      if (c.priority === 'urgent' && !(await this.authz.scopeFor(u.id, PERMS[c.queue as Queue].supervise, q)).company) throw new ForbiddenException({ code: 'supervisor_only' });
      await q.query(`update conversations set assignee_id=$2, status='with_agent' where id=$1`, [id, u.id]);
      if (c.assignee_id !== u.id) await this.sys(q, id, 'chat.agent_joined', c.language);
      await this.touch(q, id);
      return { id, status: 'with_agent', assignee_id: u.id };
    });
  }

  async staffMessages(u: AuthUser, id: string, after = 0) {
    return this.db.tx(async q => {
      const c = await this.staffConv(q, u, id, 'read');
      const rows = (await q.query(`select id, sender_type, sender_id, internal, body, created_at from chat_messages where conversation_id=$1 and id > $2 order by id`, [id, after])).rows;
      if (rows.length) await q.query(`insert into chat_reads(conversation_id,reader,last_read_id) values ($1,'staff',$2) on conflict (conversation_id,reader) do update set last_read_id=greatest(chat_reads.last_read_id, excluded.last_read_id), updated_at=now()`, [id, rows[rows.length - 1].id]);
      const reqRead = (await q.query(`select last_read_id from chat_reads where conversation_id=$1 and reader='requester'`, [id])).rows[0]?.last_read_id ?? 0;
      return { messages: rows, requesterReadUpTo: Number(reqRead), status: c.status as string, assigneeId: (c.assignee_id ?? null) as string | null, priority: c.priority as string, ticketId: (c.ticket_id ?? null) as string | null };
    });
  }

  async send(u: AuthUser, id: string, body: string, internal: boolean) {
    return this.db.tx(async q => {
      const c = await this.staffConv(q, u, id, 'read', true);
      if (c.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
      await this.mayReply(q, u, c);
      const m = (await q.query(`insert into chat_messages(conversation_id,sender_type,sender_id,body,internal) values ($1,'agent',$2,$3,$4) returning id, internal, body, created_at`, [id, u.id, body, internal])).rows[0];
      if (!internal) {
        await this.touch(q, id);
        // A first public reply in the chat also counts as the first response on the linked ticket.
        if (c.ticket_id) await q.query('update tickets set first_response_at=now() where id=$1 and first_response_at is null', [c.ticket_id]);
      }
      return m;
    });
  }

  async transfer(u: AuthUser, id: string, assigneeId: string, reason: string) {
    return this.db.tx(async q => {
      const c = await this.staffConv(q, u, id, 'assign', true);
      if (c.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
      const ok = (await q.query(`select 1 from users where id=$1 and company_id=$2 and user_type='staff' and status='active'`, [assigneeId, u.companyId])).rowCount
        && (await this.authz.scopeFor(assigneeId, PERMS[c.queue as Queue].work, q)).company;
      if (!ok) throw new BadRequestException({ code: 'assignee_not_agent' });
      await q.query(`update conversations set assignee_id=$2, status='with_agent' where id=$1`, [id, assigneeId]);
      await q.query(`insert into chat_messages(conversation_id,sender_type,sender_id,body,internal) values ($1,'agent',$2,$3,true)`, [id, u.id, `Transferred to agent ${assigneeId}: ${reason}`]);
      await this.sys(q, id, 'chat.transferred', c.language);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'chat.transferred', entityType: 'conversation', entityId: id, before: { assignee: c.assignee_id }, after: { assignee: assigneeId }, reason });
      await this.touch(q, id);
      return { id, assignee_id: assigneeId };
    });
  }

  /** Puts the conversation back in the queue as urgent so only a supervisor can pick it up. */
  async escalate(u: AuthUser, id: string, reason: string) {
    return this.db.tx(async q => {
      const c = await this.staffConv(q, u, id, 'work', true);
      if (c.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
      await this.mayReply(q, u, c);
      await q.query(`update conversations set priority='urgent', assignee_id=null, status='waiting_agent' where id=$1`, [id]);
      await q.query(`insert into chat_messages(conversation_id,sender_type,sender_id,body,internal) values ($1,'agent',$2,$3,true)`, [id, u.id, `Escalated: ${reason}`]);
      await this.sys(q, id, 'chat.escalated', c.language);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'chat.escalated', entityType: 'conversation', entityId: id, reason });
      await this.touch(q, id);
      return { id, priority: 'urgent', status: 'waiting_agent' };
    });
  }

  async toTicket(u: AuthUser, id: string, d: { category: string; subject?: string }) {
    const c = await this.db.tx(async q => { const c = await this.staffConv(q, u, id, 'read'); await this.mayReply(q, u, c); return c; });
    if (c.ticket_id) throw new ConflictException({ code: 'chat_has_ticket' });
    const said = (await this.db.query(`select body from chat_messages where conversation_id=$1 and sender_type='requester' order by id desc limit 5`, [id])).rows.map((r: any) => r.body).reverse().join('\n');
    const tk = await this.tickets.createForRequester(u, { requesterId: c.requester_id, category: d.category, subject: d.subject ?? 'Chat follow-up', description: said || 'Opened from chat', channel: 'chat' });
    await this.db.query('update conversations set ticket_id=$2 where id=$1', [id, tk.id]);
    return { ticketId: tk.id, ticketNo: tk.ticket_no };
  }

  async close(u: AuthUser, id: string, outcome: string, note?: string) {
    return this.db.tx(async q => {
      const c = await this.staffConv(q, u, id, 'read', true);
      if (c.status === 'closed') throw new ConflictException({ code: 'chat_closed' });
      await this.mayReply(q, u, c);
      await q.query(`update conversations set status='closed', outcome=$2, closed_at=now() where id=$1`, [id, outcome]);
      if (note) await q.query(`insert into chat_messages(conversation_id,sender_type,sender_id,body,internal) values ($1,'agent',$2,$3,true)`, [id, u.id, note]);
      await this.sys(q, id, 'chat.closed', c.language);
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'chat.closed', entityType: 'conversation', entityId: id, after: { outcome } });
      return { id, status: 'closed', outcome };
    });
  }

  async search(u: AuthUser, text: string) {
    const queues = await this.queuesFor(u, 'read');
    if (!queues.length) throw new ForbiddenException({ code: 'permission_denied', permission: 'support.read' });
    const like = `%${text.replace(/[\\%_]/g, m => '\\' + m)}%`;
    return (await this.db.query(
      `select c.id, c.queue, c.status, m.id as message_id, m.body, m.created_at from chat_messages m join conversations c on c.id=m.conversation_id
        where c.company_id=$1 and c.queue = any($2::text[]) and m.body ilike $3 escape '\\' order by m.id desc limit 50`, [u.companyId, queues, like])).rows;
  }
}
