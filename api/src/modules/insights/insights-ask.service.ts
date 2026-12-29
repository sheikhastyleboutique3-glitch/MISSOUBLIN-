import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { t } from '../../i18n/i18n';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { SettingsService } from '../settings/settings.service';
import { normalise } from '../bi/management-assistant.service';
import { InsightsService, RenderedCard } from './insights.service';
import { LanguageModel, LLM } from './llm.port';
import { systemPrompt, ungroundedNumbers, userPrompt } from './grounded';

/** A word list leads to specific cards (codes) or to a whole area (category). Specific beats general: "sales" shows the sales cards, not every order card. */
const TOPICS: { words: string[]; codes?: string[]; category?: string[] }[] = [
  { words: ['مبيع', 'ايراد', 'sales', 'revenue', 'vente', 'chiffre'], codes: ['sales_up', 'sales_down', 'sales_flat', 'forecast_next_week', 'm_top_product'] },
  { words: ['ذروه', 'اوقات', 'ساعه', 'busy', 'peak', 'hour', 'heure'], codes: ['best_hour'] },
  { words: ['الغاء', 'ملغ', 'رفض', 'cancel', 'refus', 'annul'], codes: ['cancel_jump', 'merchant_refusals', 'm_slow_accept'] },
  { words: ['طلب', 'order', 'commande'], category: ['orders'] },
  { words: ['مخزون', 'منتج', 'نفد', 'بضاعه', 'stock', 'product', 'produit', 'inventory', 'running low'], category: ['stock', 'products'] },
  { words: ['توصيل', 'سائق', 'موصل', 'deliver', 'driver', 'livraison', 'livreur'], category: ['delivery'] },
  { words: ['دعم', 'شكوي', 'تذكر', 'support', 'ticket', 'complaint', 'plainte'], category: ['support'] },
  { words: ['محاسب', 'مالي', 'موافق', 'مهمه', 'finance', 'account', 'approval', 'comptab', 'approbation'], category: ['finance', 'system'] },
  { words: ['تقييم', 'رضا', 'rating', 'review', 'avis', 'note'], category: ['reviews'] },
  { words: ['تاجر', 'تجار', 'merchant', 'commerçant', 'commercant'], category: ['merchants'] },
];

/**
 * "Ask the assistant". Always answers from the insight cards (rules). When management has switched the language model on
 * (setting insights.ai_enabled) AND a provider is configured, the model phrases the answer from the same facts; its answer
 * is shown only if every number in it is one of the facts. Otherwise the rule-based answer is shown and says why.
 */
@Injectable()
export class InsightsAskService {
  constructor(@Inject(DB) private readonly db: Db, private readonly insights: InsightsService, private readonly settings: SettingsService, private readonly authz: AuthzService,
    private readonly audit: AuditService, @Inject(LLM) private readonly llm: LanguageModel) {}

  status() { return { engine: 'rules+statistics', languageModel: this.llm.configured ? this.llm.name : null }; }

  private rulesAnswer(cards: RenderedCard[], question: string, lang: string) {
    const q = normalise(question);
    const hit = TOPICS.filter(tp => tp.words.some(w => q.includes(normalise(w))));
    const codes = new Set(hit.flatMap(tp => tp.codes ?? [])), cats = new Set(hit.flatMap(tp => tp.category ?? []));
    const chosen = (hit.length ? cards.filter(c => codes.has(c.code) || cats.has(c.category)) : cards).slice(0, 3);
    return { chosen, text: chosen.length ? chosen.map(c => `• ${c.text}`).join('\n') : t('insight.empty', lang) };
  }

  async ask(u: AuthUser, scope: 'company' | 'merchant', question: string, now = new Date()) {
    const q = (question ?? '').trim();
    if (q.length < 3 || q.length > 300) throw new BadRequestException({ code: 'question_invalid' });
    const lang = u.language;
    const data = scope === 'company' ? await this.insights.forCompany(u, now) : await this.insights.forMerchant(u, now);
    const shown = this.insights.present(data, lang);
    const rules = this.rulesAnswer(shown.cards, q, lang);
    const enabled = await this.settings.getValue<boolean>(this.db, u.companyId, 'insights.ai_enabled');
    let generatedBy = 'rules'; let answer = rules.text; let aiStatus: 'off' | 'not_configured' | 'used' | 'fallback' = 'off'; let reason: string | undefined;
    if (enabled && !this.llm.configured) aiStatus = 'not_configured';
    else if (enabled) {
      const facts = JSON.stringify({ score: shown.score, band: shown.band, factors: shown.factors.map(f => ({ key: f.key, value: f.value })), cards: shown.cards.map(c => ({ category: c.category, kind: c.kind, tone: c.tone, text: c.text })) });
      try {
        const out = await this.llm.complete({ system: systemPrompt(lang, scope, facts), user: userPrompt(q) });
        const bad = ungroundedNumbers(out, facts);
        if (bad.length) { aiStatus = 'fallback'; reason = 'ungrounded_numbers'; }
        else { aiStatus = 'used'; generatedBy = this.llm.name; answer = out; }
      } catch (e: any) { aiStatus = 'fallback'; reason = String(e?.message ?? 'llm_error').slice(0, 40); }
    }
    // The question itself is not stored: only that it was asked, who answered and how.
    await this.db.tx(tx => this.audit.log(tx, { companyId: u.companyId, actorId: u.id, action: 'insights.asked', entityType: 'user', entityId: u.id, after: { scope, generatedBy, aiStatus, reason: reason ?? null } }));
    return { answer, generatedBy, aiStatus, ...(reason ? { fallbackReason: reason } : {}), basedOn: rules.chosen.map(c => ({ code: c.code, category: c.category })), generatedAt: now.toISOString(),
      note: generatedBy === 'rules' ? t('insight.note_rules', lang) : t('insight.note_model', lang) };
  }
}
