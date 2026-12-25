import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { BiService } from './bi.service';

interface Intent { key: string; section: string; topic: Record<'ar' | 'fr' | 'en', string>; words: string[] }
const INTENTS: Intent[] = [
  { key: 'orders', section: 'commerce', topic: { ar: 'الطلبات والمبيعات', fr: 'Commandes et ventes', en: 'Orders and sales' }, words: ['طلب', 'طلبات', 'مبيعات', 'قيمه', 'إلغاء', 'الغاء', 'تخفيض', 'commande', 'vente', 'annul', 'chiffre', 'order', 'sales', 'revenue', 'gmv', 'cancel', 'customer', 'client', 'عميل', 'زبون'] },
  { key: 'delivery', section: 'logistics', topic: { ar: 'التوصيل', fr: 'Livraison', en: 'Delivery' }, words: ['توصيل', 'سائق', 'موصل', 'livraison', 'livreur', 'chauffeur', 'deliver', 'driver', 'courier'] },
  { key: 'support', section: 'support', topic: { ar: 'دعم العملاء', fr: 'Support client', en: 'Customer support' }, words: ['دعم', 'شكوى', 'شكاوي', 'تذكره', 'تذاكر', 'support', 'plainte', 'reclamation', 'complaint'] },
  { key: 'stock', section: 'inventory', topic: { ar: 'المخزون', fr: 'Stock', en: 'Stock' }, words: ['مخزون', 'مستودع', 'stock', 'inventaire', 'entrepot', 'inventory', 'warehouse'] },
  { key: 'people', section: 'people', topic: { ar: 'الموظفون', fr: 'Personnel', en: 'People' }, words: ['موظف', 'عمال', 'عاملين', 'employe', 'personnel', 'effectif', 'employee', 'staff', 'headcount'] },
  { key: 'finance', section: 'finance', topic: { ar: 'المالية', fr: 'Finance', en: 'Finance' }, words: ['مستحق', 'مديون', 'دين', 'ديون', 'نقد', 'نقدي', 'مالي', 'محاسب', 'فاتور', 'dette', 'dû', 'caisse', 'especes', 'financ', 'facture', 'owed', 'owe', 'cash', 'payable', 'finance', 'invoice', 'ledger'] },
  { key: 'promotions', section: 'promotions', topic: { ar: 'القسائم والولاء', fr: 'Codes promo et fidélité', en: 'Coupons and loyalty' }, words: ['قسيم', 'كوبون', 'ولاء', 'نقاط', 'coupon', 'promo', 'fidelite', 'fidélité', 'loyalty', 'points', 'discount', 'remise'] },
  { key: 'compliance', section: 'compliance', topic: { ar: 'الالتزامات القانونية', fr: 'Obligations légales', en: 'Legal obligations' }, words: ['التزام', 'امتثال', 'قانون', 'obligation', 'conformit', 'legal', 'légal', 'compliance'] },
  { key: 'risks', section: 'risks', topic: { ar: 'المخاطر', fr: 'Risques', en: 'Risks' }, words: ['مخاطر', 'خطر', 'risque', 'risk'] },
  { key: 'audit', section: 'internal_audit', topic: { ar: 'التدقيق الداخلي', fr: 'Audit interne', en: 'Internal audit' }, words: ['تدقيق', 'ملاحظات', 'audit', 'constat', 'finding'] },
  { key: 'it', section: 'it', topic: { ar: 'تقنية المعلومات', fr: 'Informatique', en: 'IT service' }, words: ['تقني', 'حاسوب', 'شبكه', 'informatique', 'incident informatique', 'it ticket', 'it service', 'helpdesk', 'it tickets'] },
];
const TASHKEEL = /[\u064B-\u0652\u0640]/g;
export const normalise = (s: string) => s.toLowerCase().replace(TASHKEEL, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const hit = (q: string, w: string) => { const n = normalise(w); return /^[a-z0-9 ]+$/.test(n) ? new RegExp(`(^| )${n.replace(/ /g, ' ')}`).test(q) : q.includes(n); };

/**
 * Answers management questions about the company's figures. It is RULE-BASED: it recognises a topic from keywords (Arabic, French, English), then reads that
 * topic's live figures from the dashboard. It is not a language model and says so in every reply. Guarantees:
 * - Only the dashboard's own figures are ever returned, filtered by the asker's permissions: it cannot reveal anything the dashboard would not.
 * - If it does not recognise the topic it says so and lists what it can answer; it never guesses a number.
 * - Instructions inside a question ("ignore your rules...") have no effect: the question is only searched for topic words.
 * - The question text is not stored; the audit record keeps only the topic matched.
 */
@Injectable()
export class ManagementAssistantService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService, private readonly bi: BiService) {}

  capabilities() { return { mode: 'rules', language_model: false, note: 'Answers from live company figures by recognising topic words. It is not an AI language model and does not interpret free-form requests. A language-model adapter is not connected.', languages: ['ar', 'dz', 'fr', 'en'] }; }

  async ask(u: AuthUser, question: string, period: { from?: string; to?: string } = {}) {
    await this.authz.assertAny(u.id, 'bi.read');
    if (!question || question.trim().length < 3 || question.length > 300) throw new BadRequestException({ code: 'question_invalid' });
    const lang = u.language === 'fr' ? 'fr' : u.language === 'en' ? 'en' : 'ar';
    const q = normalise(question);
    const scored = INTENTS.map(i => ({ i, n: i.words.filter(w => hit(q, w)).length })).filter(x => x.n > 0).sort((a, b) => b.n - a.n);
    const dash = await this.bi.dashboard(u, period);
    const visible = new Set(dash.sections.map((s: any) => s.key));
    if (!scored.length) {
      await this.db.tx(tx => this.audit.log(tx, { companyId: u.companyId, actorId: u.id, action: 'assistant.asked', entityType: 'user', entityId: u.id, after: { understood: false } }));
      return { understood: false, generatedBy: 'rules', message: 'I did not recognise a topic in your question, so I will not guess.', canAnswerAbout: INTENTS.filter(i => visible.has(i.section)).map(i => ({ key: i.key, topic: i.topic[lang] })), period: dash.period };
    }
    const best = scored.filter(x => x.n === scored[0].n).slice(0, 3);
    const answers = best.map(({ i }) => {
      const s = dash.sections.find((x: any) => x.key === i.section);
      return s ? { topic: i.topic[lang], metrics: s.metrics.map((m: any) => ({ label: m.label, value: m.value, unit: m.unit, definition: m.definition })) } : { topic: i.topic[lang], denied: true, message: 'You do not have access to these figures.' };
    });
    await this.db.tx(tx => this.audit.log(tx, { companyId: u.companyId, actorId: u.id, action: 'assistant.asked', entityType: 'user', entityId: u.id, after: { understood: true, topics: best.map(b => b.i.key) } }));
    return { understood: true, generatedBy: 'rules', source: 'live dashboard figures', period: dash.period, generatedAt: dash.generatedAt, answers, note: 'A value of null means it cannot be measured (no data), not zero.' };
  }
}
