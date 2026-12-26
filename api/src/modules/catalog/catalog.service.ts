import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';
import { AuditService } from '../audit/audit.service';
import { AuthzService } from '../identity/authz.service';
import { AuthUser } from '../identity/auth.service';
import { MerchantsService } from '../merchants/merchants.service';

const like = (s: string) => `%${s.replace(/[\\%_]/g, m => '\\' + m)}%`;
const fin = (n: number | undefined, d: number) => (typeof n === 'number' && Number.isFinite(n) ? Math.trunc(n) : d);
const page = (limit?: number, offset?: number) => [Math.min(Math.max(fin(limit, 20), 1), 50), Math.max(fin(offset, 0), 0)] as const;

export interface ProductInput { name: string; description?: string; basePrice: number; trackStock?: boolean; stockQty?: number }

@Injectable()
export class CatalogService {
  constructor(@Inject(DB) private readonly db: Db, private readonly authz: AuthzService,
    private readonly audit: AuditService, private readonly merchants: MerchantsService) {}

  // ---- categories ----
  async createCategory(actor: AuthUser, d: { code: string; names: { dz: string; ar: string; fr: string; en: string }; sort?: number }) {
    await this.authz.assert(actor.id, 'catalog.categories.manage');
    return this.db.tx(async q => {
      let r;
      try { r = await q.query('insert into categories(company_id,code,names,sort) values ($1,$2,$3,$4) returning *', [actor.companyId, d.code, JSON.stringify(d.names), d.sort ?? 0]); }
      catch (e: any) { if (e.code === '23505' || String(e.message).includes('unique')) throw new ConflictException({ code: 'duplicate_category' }); throw e; }
      await this.audit.log(q, { companyId: actor.companyId, actorId: actor.id, action: 'category.create', entityType: 'category', entityId: r.rows[0].id, after: r.rows[0] });
      return r.rows[0];
    });
  }
  async listCategories(companyId: string) {
    return (await this.db.query('select id, code, names from categories where company_id=$1 and active order by sort, code', [companyId])).rows;
  }

  // ---- merchant-side products ----
  private validate(d: ProductInput) {
    if (d.trackStock && (d.stockQty === undefined || d.stockQty < 0)) throw new BadRequestException({ code: 'stock_required' });
  }

  async createProduct(u: AuthUser, d: ProductInput) {
    const c = await this.merchants.context(u, { write: true }); this.validate(d);
    return (await this.db.query(
      `insert into products(merchant_id,name,description,base_price,track_stock,stock_qty) values ($1,$2,$3,$4,$5,$6) returning *`,
      [c.merchantId, d.name, d.description ?? null, d.basePrice, !!d.trackStock, d.trackStock ? d.stockQty : null])).rows[0];
  }

  async updateProduct(u: AuthUser, id: string, d: Partial<ProductInput> & { active?: boolean }) {
    const c = await this.merchants.context(u, { write: true });
    return this.db.tx(async q => {
      const cur = (await q.query('select * from products where id=$1 and merchant_id=$2 for update', [id, c.merchantId])).rows[0];
      if (!cur) throw new NotFoundException({ code: 'product_not_found' });
      const next = { name: d.name ?? cur.name, description: d.description ?? cur.description, base_price: d.basePrice ?? cur.base_price,
        track_stock: d.trackStock ?? cur.track_stock, stock_qty: d.stockQty ?? cur.stock_qty, active: d.active ?? cur.active };
      if (next.track_stock && next.stock_qty == null) throw new BadRequestException({ code: 'stock_required' });
      return (await q.query(
        `update products set name=$2,description=$3,base_price=$4,track_stock=$5,stock_qty=$6,active=$7 where id=$1 returning *`,
        [id, next.name, next.description, next.base_price, next.track_stock, next.track_stock ? next.stock_qty : null, next.active])).rows[0];
    });
  }

  async addVariant(u: AuthUser, productId: string, d: { name: string; price: number; stockQty?: number }) {
    const c = await this.merchants.context(u, { write: true });
    const own = await this.db.query('select 1 from products where id=$1 and merchant_id=$2', [productId, c.merchantId]);
    if (!own.rowCount) throw new NotFoundException({ code: 'product_not_found' });
    return (await this.db.query('insert into product_variants(product_id,name,price,stock_qty) values ($1,$2,$3,$4) returning *', [productId, d.name, d.price, d.stockQty ?? null])).rows[0];
  }

  async listOwnProducts(u: AuthUser) {
    const c = await this.merchants.context(u);
    return (await this.db.query(
      `select p.*, coalesce((select json_agg(v order by v.name) from product_variants v where v.product_id=p.id), '[]') as variants
         from products p where p.merchant_id=$1 order by p.created_at desc`, [c.merchantId])).rows;
  }

  // ---- public marketplace search (approved merchants only) ----
  async searchMerchants(companyId: string, f: { q?: string; categoryCode?: string; wilaya?: string; limit?: number; offset?: number }) {
    const [limit, offset] = page(f.limit, f.offset);
    return (await this.db.query(
      `select m.id, m.name, c.code as category_code, c.names as category_names,
              (select round(avg(r.rating),1)::float from order_reviews r where r.merchant_id=m.id) as avg_rating,
              (select count(*)::int from order_reviews r where r.merchant_id=m.id) as review_count,
              (select json_agg(json_build_object('id',b.id,'name',b.name,'wilaya',b.wilaya,'commune',b.commune,'accepting',b.accepting_orders))
                 from merchant_branches b where b.merchant_id=m.id and b.active) as branches
         from merchants m left join categories c on c.id = m.category_id
        where m.company_id=$1 and m.status='approved'
          and exists (select 1 from merchant_branches b where b.merchant_id=m.id and b.active
                        and ($4::text is null or b.wilaya = $4))
          and ($2::text is null or m.name ilike $2 escape '\\')
          and ($3::text is null or c.code = $3)
        order by m.name limit $5 offset $6`,
      [companyId, f.q ? like(f.q) : null, f.categoryCode ?? null, f.wilaya ?? null, limit, offset])).rows;
  }

  async searchProducts(companyId: string, merchantId: string, f: { q?: string; minPrice?: number; maxPrice?: number; inStock?: boolean; limit?: number; offset?: number }) {
    const [limit, offset] = page(f.limit, f.offset);
    const m = (await this.db.query(`select 1 from merchants where id=$1 and company_id=$2 and status='approved'`, [merchantId, companyId])).rowCount;
    if (!m) throw new NotFoundException({ code: 'merchant_not_found' });
    return (await this.db.query(
      `select p.id, p.name, p.description, p.base_price,
              (select f.id from files f where f.purpose='product_image' and f.entity_id=p.id and f.retired_at is null order by f.created_at desc limit 1) as image_id,
              (not p.track_stock or p.stock_qty > 0) as available,
              coalesce((select json_agg(json_build_object('id',v.id,'name',v.name,'price',v.price) order by v.name)
                          from product_variants v where v.product_id=p.id and v.active), '[]') as variants
         from products p
        where p.merchant_id=$1 and p.active
          and ($2::text is null or p.name ilike $2 escape '\\')
          and ($3::numeric is null or p.base_price >= $3) and ($4::numeric is null or p.base_price <= $4)
          and (not coalesce($5::boolean, false) or not p.track_stock or p.stock_qty > 0)
        order by p.name limit $6 offset $7`,
      [merchantId, f.q ? like(f.q) : null, f.minPrice ?? null, f.maxPrice ?? null, f.inStock ?? null, limit, offset])).rows;
  }
}
