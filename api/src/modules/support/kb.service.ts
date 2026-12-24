import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { Locale } from '../../i18n/i18n';
import { normalize } from '../assistant/language';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';

const STOP = new Set(['the', 'and', 'for', 'you', 'how', 'can', 'what', 'with', 'are', 'est', 'les', 'des', 'une', 'pour', 'dans', 'que', 'qui', 'mon', 'ma', 'mes', 'من', 'في', 'على', 'عن', 'هل', 'ما', 'هذا', 'هاد', 'كيف', 'واش']);
const tokens = (s: string) => [...new Set(normalize(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !STOP.has(w)))];

/** Published help articles. The assistant answers from these only; the company writes them, nothing is made up. */
@Injectable()
export class KbService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService, private readonly audit: AuditService) {}

  async create(u: AuthUser, d: { language: string; title: string; body: string; keywords?: string }) {
    await this.authz.assert(u.id, 'support.kb.manage');
    return this.db.tx(async q => {
      const a = (await q.query('insert into kb_articles(company_id,language,title,body,keywords,updated_by) values ($1,$2,$3,$4,$5,$6) returning *', [u.companyId, d.language, d.title, d.body, d.keywords ?? '', u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'kb.create', entityType: 'kb_article', entityId: a.id, after: a });
      return a;
    });
  }

  async update(u: AuthUser, id: string, d: { title?: string; body?: string; keywords?: string; active?: boolean }) {
    await this.authz.assert(u.id, 'support.kb.manage');
    return this.db.tx(async q => {
      const before = (await q.query('select * from kb_articles where id=$1 and company_id=$2 for update', [id, u.companyId])).rows[0];
      if (!before) throw new NotFoundException({ code: 'article_not_found' });
      const a = (await q.query('update kb_articles set title=$2, body=$3, keywords=$4, active=$5, updated_by=$6, updated_at=now() where id=$1 returning *',
        [id, d.title ?? before.title, d.body ?? before.body, d.keywords ?? before.keywords, d.active ?? before.active, u.id])).rows[0];
      await this.audit.log(q, { companyId: u.companyId, actorId: u.id, action: 'kb.update', entityType: 'kb_article', entityId: id, before, after: a });
      return a;
    });
  }

  async list(u: AuthUser, language?: string) {
    await this.authz.assert(u.id, 'support.read');
    return (await this.db.query('select * from kb_articles where company_id=$1 and ($2::text is null or language=$2) order by language, title', [u.companyId, language ?? null])).rows;
  }

  /** Best article for a question, or null when nothing matches well enough. Title hits weigh most, then keywords, then body. */
  async search(companyId: string, query: string, lang: Locale, limit = 1): Promise<{ title: string; body: string; score: number }[]> {
    const qt = tokens(query); if (!qt.length) return [];
    const rows = (await this.db.query('select title, body, keywords from kb_articles where company_id=$1 and language=$2 and active', [companyId, lang])).rows;
    return rows.map((r: any) => {
      const title = normalize(r.title), kw = normalize(r.keywords), body = normalize(r.body);
      let score = 0; for (const w of qt) score += title.includes(w) ? 3 : kw.includes(w) ? 2 : body.includes(w) ? 1 : 0;
      return { title: r.title, body: r.body, score };
    }).filter(r => r.score >= 3).sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
