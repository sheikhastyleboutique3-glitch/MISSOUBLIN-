import { pageSql } from '../../common/paging';
import { Inject, Injectable } from '@nestjs/common';
import { Db, DB, Queryable } from '../../db/db';
import { AuthUser } from '../identity/auth.service';
import { t } from '../../i18n/i18n';

/** In-app inbox. Rows store a kind and parameters; the text is rendered in the reader's own language when fetched. */
@Injectable()
export class NotificationsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async notify(q: Queryable, userId: string, kind: string, params: Record<string, string | number> = {}) {
    await q.query('insert into notifications(user_id,kind,params) values ($1,$2,$3)', [userId, kind, JSON.stringify(params)]);
  }

  async list(u: AuthUser, unreadOnly = false) {
    const rows = (await this.db.query(
      `select id, kind, params, read_at, created_at from notifications where user_id=$1 and ($2::boolean = false or read_at is null) order by created_at desc ${pageSql(100)}`, [u.id, unreadOnly])).rows;
    return rows.map((r: any) => ({ ...r, text: t(`notify.${r.kind}`, u.language, r.params) }));
  }

  async markAllRead(u: AuthUser) {
    await this.db.query('update notifications set read_at=now() where user_id=$1 and read_at is null', [u.id]);
  }
}
