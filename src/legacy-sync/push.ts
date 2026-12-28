import { Client } from 'pg';
import { DATA_TIMEZONE } from '../common/constants/timezone';
import { alertMessage, AlertMessage, AlertSource } from '../push/alert-message';

/** alert ที่เก่ากว่านี้ไม่ push — กันประวัติที่เพิ่งโหลดหรือ backlog หลังตัว sync หยุดไปนาน */
export const PUSH_WINDOW = '15 minutes';
export const PUSH_BATCH_SIZE = 500;

export interface Publisher {
  publish(messages: AlertMessage[]): Promise<void>;
}

/**
 * ส่ง alert ที่ sync เข้ามาแล้วแต่ยังไม่เคยส่ง คืนจำนวนที่ส่ง
 *
 * จด id หลัง broker ยืนยันแล้วเท่านั้น: ถ้าล้มตรงกลาง รอบหน้าจะส่งซ้ำ ไม่ใช่หาย
 */
export async function pushAlerts(target: Client, publisher: Publisher): Promise<number> {
  await target.query(`DELETE FROM legacy_sync.pushed WHERE "pushedAt" < now() - interval '1 day'`);
  let sent = 0;
  for (;;) {
    const { rows } = await target.query<AlertSource>(
      `SELECT l.id, l."mcuId" AS sn, l.message, l.probe, d.name, d.hospital, d.ward
       FROM "TempLogs" l JOIN "Devices" d ON d.sn = l."mcuId"
       WHERE l."isAlert"
         AND l."createdAt" >= (clock_timestamp() AT TIME ZONE '${DATA_TIMEZONE}') - interval '${PUSH_WINDOW}'
         AND NOT EXISTS (SELECT 1 FROM legacy_sync.pushed p WHERE p.id = l.id)
       ORDER BY l."createdAt" LIMIT ${PUSH_BATCH_SIZE}`,
    );
    if (!rows.length) return sent;
    await publisher.publish(rows.map(alertMessage));
    await target.query(
      `INSERT INTO legacy_sync.pushed (id) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING`,
      [rows.map((r) => r.id)],
    );
    sent += rows.length;
    if (rows.length < PUSH_BATCH_SIZE) return sent;
  }
}
