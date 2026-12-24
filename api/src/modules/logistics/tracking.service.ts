import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Db, DB } from '../../db/db';

/** Public tracking by tracking number. Returns statuses and times only, never names, addresses, amounts or driver identity. */
@Injectable()
export class TrackingService {
  constructor(@Inject(DB) private readonly db: Db) {}
  async byNumber(trackingNo: string) {
    const p = (await this.db.query('select id, status, tracking_no from parcels where tracking_no=$1', [trackingNo.trim().toUpperCase()])).rows[0];
    if (!p) throw new NotFoundException({ code: 'tracking_not_found' });
    const events = (await this.db.query('select status, created_at from tracking_events where parcel_id=$1 order by id', [p.id])).rows;
    return { trackingNo: p.tracking_no, status: p.status, events };
  }
}
