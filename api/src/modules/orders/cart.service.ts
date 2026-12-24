import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { toCents, fromCents } from '../../common/money';
import { AuthUser } from '../identity/auth.service';

@Injectable()
export class CartService {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Cart holds only product ids and quantities. Prices are always read fresh from the catalog. */
  async get(u: AuthUser) {
    const cart = (await this.db.query('select id, merchant_id from carts where user_id=$1', [u.id])).rows[0];
    if (!cart) return { merchantId: null, items: [], subtotal: '0.00' };
    const items = (await this.db.query(
      `select ci.id, ci.qty, p.id as product_id, p.name as product_name, p.active as product_active, v.id as variant_id, v.name as variant_name,
              coalesce(v.price, p.base_price) as unit_price
         from cart_items ci join products p on p.id=ci.product_id left join product_variants v on v.id=ci.variant_id
        where ci.cart_id=$1 order by ci.id`, [cart.id])).rows;
    const subtotal = items.reduce((s: number, i: any) => s + toCents(i.unit_price) * i.qty, 0);
    return { merchantId: cart.merchant_id, items, subtotal: fromCents(subtotal) };
  }

  async setItem(u: AuthUser, d: { productId: string; variantId?: string; qty: number }) {
    return this.db.tx(async q => {
      const p = (await q.query(
        `select p.id, p.merchant_id from products p join merchants m on m.id=p.merchant_id where p.id=$1 and p.active and m.status='approved' and m.company_id=$2`,
        [d.productId, u.companyId])).rows[0];
      if (!p) throw new NotFoundException({ code: 'product_not_found' });
      if (d.variantId) {
        const v = await q.query('select 1 from product_variants where id=$1 and product_id=$2 and active', [d.variantId, d.productId]);
        if (!v.rowCount) throw new NotFoundException({ code: 'variant_not_found' });
      } else {
        const hasVariants = await q.query('select 1 from product_variants where product_id=$1 and active', [d.productId]);
        if (hasVariants.rowCount) throw new BadRequestException({ code: 'variant_required' });
      }
      let cart = (await q.query('select * from carts where user_id=$1 for update', [u.id])).rows[0];
      if (!cart) cart = (await q.query('insert into carts(user_id, merchant_id) values ($1,$2) returning *', [u.id, p.merchant_id])).rows[0];
      if (cart.merchant_id && cart.merchant_id !== p.merchant_id) {
        const n = (await q.query('select 1 from cart_items where cart_id=$1', [cart.id])).rowCount;
        if (n) throw new BadRequestException({ code: 'cart_other_merchant' }); // customer must clear the cart first
      }
      await q.query('update carts set merchant_id=$2, updated_at=now() where id=$1', [cart.id, p.merchant_id]);
      if (d.qty === 0) {
        await q.query(`delete from cart_items where cart_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid`, [cart.id, d.productId, d.variantId ?? null]);
      } else {
        const upd = await q.query(`update cart_items set qty=$4 where cart_id=$1 and product_id=$2 and variant_id is not distinct from $3::uuid`, [cart.id, d.productId, d.variantId ?? null, d.qty]);
        if (!upd.rowCount) await q.query('insert into cart_items(cart_id,product_id,variant_id,qty) values ($1,$2,$3,$4)', [cart.id, d.productId, d.variantId ?? null, d.qty]);
      }
    }).then(() => this.get(u));
  }

  async clear(u: AuthUser) {
    await this.db.query('delete from cart_items where cart_id in (select id from carts where user_id=$1)', [u.id]);
    await this.db.query('update carts set merchant_id=null where user_id=$1', [u.id]);
  }
}
