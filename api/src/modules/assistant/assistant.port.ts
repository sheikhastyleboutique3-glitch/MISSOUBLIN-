import { Locale, t } from '../../i18n/i18n';
import { detectIntent, detectLanguage, extractOrderRef, Intent, saysNoOrder } from './language';

export const ASSISTANT = Symbol('ASSISTANT');

export interface OrderInfo { id: string; orderNo: string; status: string; trackingNo: string | null }
/** Everything the assistant may do. Each tool runs on the server with the customer's own permissions. */
export interface AssistantTools {
  orderByRef(ref: { orderNo?: string; trackingNo?: string }): Promise<OrderInfo | null>;
  latestOrder(): Promise<OrderInfo | null>;
  createTicket(d: { category: string; description: string; orderId?: string }): Promise<{ ticketNo: string }>;
  searchKb(query: string, lang: Locale): Promise<{ title: string; body: string } | null>;
}
export interface AssistantInput { text: string; preferredLanguage: Locale; context: Record<string, any>; tools: AssistantTools }
export interface AssistantResult { text: string; language: Locale; intent: Intent; context: Record<string, any>; handoff?: boolean; tools: string[] }

/**
 * Port for the support assistant. A language-model adapter can replace the default rules, but it may only
 * use the tools above: it never reads the database or invents order data, and handoff stays the safe default.
 */
export interface AssistantPort { readonly name: string; reply(i: AssistantInput): Promise<AssistantResult> }

const COMPLAINT_CATEGORY = (text: string): string => {
  const x = text.toLowerCase();
  if (/(retard|late|delay|تاخر|تأخر)/.test(x)) return 'delivery_delay';
  if (/(cass|broken|damag|مكسور|تالف)/.test(x)) return 'damaged_goods';
  if (/(manque|missing|ناقص|not received|pas re[cç]u|ما وصل|ماوصل)/.test(x)) return 'missing_parcel';
  return 'order_problem';
};

/** Deterministic assistant: answers only from real order data and published help articles, otherwise hands over to a person. */
export class RuleBasedAssistant implements AssistantPort {
  readonly name = 'rules';

  async reply(i: AssistantInput): Promise<AssistantResult> {
    const lang = detectLanguage(i.text, i.preferredLanguage);
    const intent = detectIntent(i.text);
    const ctx = { ...i.context }; const used: string[] = [];
    const out = (text: string, extra: Partial<AssistantResult> = {}): AssistantResult => ({ text, language: lang, intent, context: ctx, tools: used, ...extra });
    const statusText = (o: OrderInfo) => [
      t('assistant.order_status', lang, { order: o.orderNo, status: t(`order.status.${o.status}`, lang) }),
      o.trackingNo ? t('assistant.tracking', lang, { tracking: o.trackingNo }) : '',
      t('assistant.no_eta', lang)].filter(Boolean).join(' ');

    // 1) a conversation step is waiting for an answer
    if (ctx.step === 'await_order') {
      const ref = extractOrderRef(i.text);
      if (ref.orderNo || ref.trackingNo) {
        used.push('orderByRef'); const o = await i.tools.orderByRef(ref);
        if (o) { ctx.orderId = o.id; } else { ctx.step = 'await_description'; return out(`${t('assistant.order_not_found', lang)} ${t('assistant.ask_description', lang)}`); }
      } else if (!saysNoOrder(i.text)) { used.push('latestOrder'); }
      ctx.step = 'await_description';
      return out(t('assistant.ask_description', lang));
    }
    if (ctx.step === 'await_description') {
      used.push('createTicket');
      const tk = await i.tools.createTicket({ category: ctx.category ?? 'other', description: i.text, orderId: ctx.orderId });
      ctx.step = undefined; ctx.orderId = undefined; ctx.category = undefined;
      return out(t('assistant.ticket_created', lang, { ticket: tk.ticketNo }), { handoff: true });
    }

    // 2) a person asked for a human
    if (intent === 'human') return out(t('assistant.handoff', lang), { handoff: true });

    // 3) problems and refund requests: collect the missing details, then open a ticket. Outcomes are never promised.
    if (intent === 'complaint' || intent === 'refund') {
      ctx.category = intent === 'refund' ? 'refund' : COMPLAINT_CATEGORY(i.text);
      const ref = extractOrderRef(i.text); let order: OrderInfo | null = null;
      if (ref.orderNo || ref.trackingNo) { used.push('orderByRef'); order = await i.tools.orderByRef(ref); }
      const prefix = intent === 'refund' ? `${t('assistant.refund_note', lang)} ` : '';
      if (order) ctx.orderId = order.id;
      if (!order && !(ref.orderNo || ref.trackingNo)) { ctx.step = 'await_order'; return out(prefix + t('assistant.ask_order', lang)); }
      if (i.text.trim().length >= 25) {
        used.push('createTicket');
        const tk = await i.tools.createTicket({ category: ctx.category, description: i.text, orderId: ctx.orderId });
        ctx.step = undefined; ctx.orderId = undefined; ctx.category = undefined;
        return out(prefix + t('assistant.ticket_created', lang, { ticket: tk.ticketNo }), { handoff: true });
      }
      ctx.step = 'await_description';
      return out(prefix + (order ? '' : `${t('assistant.order_not_found', lang)} `) + t('assistant.ask_description', lang));
    }

    // 4) order status from real data only
    if (intent === 'order_status') {
      const ref = extractOrderRef(i.text); let o: OrderInfo | null;
      if (ref.orderNo || ref.trackingNo) { used.push('orderByRef'); o = await i.tools.orderByRef(ref); if (!o) return out(t('assistant.order_not_found', lang)); }
      else { used.push('latestOrder'); o = await i.tools.latestOrder(); if (!o) return out(t('assistant.no_orders', lang)); }
      return out(statusText(o));
    }

    if (intent === 'thanks') return out(t('assistant.thanks', lang));
    if (intent === 'bye') return out(t('assistant.bye', lang));
    if (intent === 'greeting' && i.text.trim().split(/\s+/).length <= 3) return out(t('assistant.greeting', lang));

    // 5) published help articles
    used.push('searchKb'); const a = await i.tools.searchKb(i.text, lang);
    if (a) { ctx.unknown = 0; return out(`${t('assistant.faq_intro', lang, { title: a.title })}\n${a.body}`); }

    // 6) nothing reliable: ask once, then hand over to a person
    ctx.unknown = (ctx.unknown ?? 0) + 1;
    if (ctx.unknown >= 2) return out(t('assistant.handoff', lang), { handoff: true });
    return out(t('assistant.no_answer_retry', lang));
  }
}
