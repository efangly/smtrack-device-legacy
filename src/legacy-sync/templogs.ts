import { Client } from 'pg';
import { DATA_TIMEZONE } from '../common/constants/timezone';
import { LOG_COLUMNS } from '../backup/archive-export.service';
import { toJson, transaction } from './db';
import { getState, setState } from './state';

export const BATCH_SIZE = 2000;
/** createdAt ถูกตั้งตอน API รับ แต่เขียนลง DB ทีหลังผ่าน queue จึงต้องอ่านย้อน */
export const OVERLAP = '10 minutes';
/** เผื่อนาฬิกาของระบบเก่ากับ DB ใหม่คลาดกันช่วงเที่ยงคืน */
export const DELETE_MARGIN = '15 minutes';

const quoted = LOG_COLUMNS.map((c) => `"${c}"`).join(', ');
const rowHash = `md5(ROW(${quoted})::text)`;
const WATERMARK = 'templogs.watermark';

type LogRow = Record<(typeof LOG_COLUMNS)[number], any>;

/** เขียนแบบซ้ำได้ คืนจำนวนแถวที่ข้ามเพราะยังไม่มี device ปลายทาง (รอบเต็มจะเก็บตกเอง) */
export async function upsertLogs(target: Client, rows: LogRow[]): Promise<number> {
  if (!rows.length) return 0;
  const json = toJson(rows);
  const incoming = `json_populate_recordset(NULL::"TempLogs", $1::json)`;
  // PK จริงคือ (id, createdAt): ถ้า createdAt ถูกแก้ ต้องลบแถวเก่าก่อน ไม่งั้นได้สองแถว
  await target.query(
    `DELETE FROM "TempLogs" t USING ${incoming} n
     WHERE t.id = n.id AND t."createdAt" <> n."createdAt"`,
    [json],
  );
  const set = LOG_COLUMNS.filter((c) => c !== 'id' && c !== 'createdAt')
    .map((c) => `"${c}" = excluded."${c}"`)
    .join(', ');
  const { rows: result } = await target.query(
    `WITH n AS (
       SELECT ${quoted} FROM ${incoming} r
       WHERE EXISTS (SELECT 1 FROM "Devices" d WHERE d.sn = r."mcuId")
     ), written AS (
       INSERT INTO "TempLogs" (${quoted}) SELECT ${quoted} FROM n
       ON CONFLICT ("id", "createdAt") DO UPDATE SET ${set}
     )
     SELECT count(*)::int AS count FROM n`,
    [json],
  );
  return rows.length - result[0].count;
}

async function saveWatermark(target: Client, seen: string | null): Promise<void> {
  if (!seen) return;
  const current = await getState(target, WATERMARK);
  if (!current || seen > current) await setState(target, WATERMARK, seen);
}

const newer = (a: string | null, b: string) => (!a || b > a ? b : a);

/** รอบเร็ว: เฉพาะแถวใหม่ตั้งแต่ watermark */
export async function syncRecentLogs(source: Client, target: Client) {
  const watermark = await getState(target, WATERMARK);
  if (!watermark) return null;
  return transaction(source, () =>
    transaction(target, async () => {
      // DECLARE ไม่รับ bind parameter — ตรวจรูปแบบก่อนต่อเป็น literal
      if (!/^[0-9: .-]+$/.test(watermark)) throw new Error(`invalid watermark: ${watermark}`);
      await source.query(
        `DECLARE recent NO SCROLL CURSOR FOR
         SELECT ${quoted} FROM "TempLogs"
         WHERE "createdAt" >= '${watermark}'::timestamp - interval '${OVERLAP}'`,
      );
      let read = 0;
      let skipped = 0;
      let seen: string | null = null;
      for (;;) {
        const { rows } = await source.query<LogRow>(`FETCH ${BATCH_SIZE} FROM recent`);
        if (!rows.length) break;
        read += rows.length;
        skipped += await upsertLogs(target, rows);
        for (const row of rows) seen = newer(seen, row.createdAt);
      }
      await saveWatermark(target, seen);
      return { read, skipped };
    }),
  );
}

export interface LogDiff {
  id: string;
  createdAt: string;
  state: 'missing' | 'changed';
}

/** ไล่ทุกแถวของต้นทางตาม PK (ต้นทางไม่มี index ที่ createdAt) แล้วคืนแถวที่ปลายทางไม่ตรง */
export async function* diffLogs(source: Client, target: Client) {
  let after = '';
  for (;;) {
    const { rows } = await source.query<{ id: string; createdAt: string; hash: string }>(
      `SELECT id, "createdAt", ${rowHash} AS hash FROM "TempLogs"
       WHERE id > $1 ORDER BY id LIMIT ${BATCH_SIZE}`,
      [after],
    );
    if (!rows.length) return;
    after = rows[rows.length - 1].id;
    const existing = await target.query<{ id: string; createdAt: string; hash: string }>(
      `SELECT id, "createdAt", ${rowHash} AS hash FROM "TempLogs" WHERE id = ANY($1::text[])`,
      [rows.map((r) => r.id)],
    );
    const hashes = new Map(existing.rows.map((r) => [`${r.id}|${r.createdAt}`, r.hash]));
    const diffs: LogDiff[] = [];
    for (const row of rows) {
      const hash = hashes.get(`${row.id}|${row.createdAt}`);
      if (hash !== row.hash) {
        diffs.push({
          id: row.id,
          createdAt: row.createdAt,
          state: hash === undefined ? 'missing' : 'changed',
        });
      }
    }
    yield { rows, diffs };
  }
}

export async function deletionBoundary(target: Client): Promise<string> {
  const { rows } = await target.query(
    `SELECT date_trunc('day',
       (clock_timestamp() AT TIME ZONE '${DATA_TIMEZONE}') + interval '${DELETE_MARGIN}')::text AS b`,
  );
  return rows[0].b;
}

/**
 * แถวของ "วันนี้" ที่ปลายทางมีแต่ต้นทางไม่มีแล้ว = ถูกลบด้วยมือ
 * แถวก่อนวันนี้ไม่นับ เพราะระบบเก่าลบทิ้งทุกคืน (DELETE /legacy/backup/:id)
 *
 * ⚠️ ต้องคำนวณเส้นแบ่ง "หลัง" ถามต้นทาง: ถ้าคำนวณก่อนแล้ว cron ลบรันคั่นกลาง
 * แถวของเมื่อวานจะดูเหมือนถูกลบด้วยมือแล้วหายจากปลายทางไปด้วย
 */
export async function findDeletedLogs(source: Client, target: Client): Promise<string[]> {
  const start = await deletionBoundary(target);
  const gone: string[] = [];
  let after = '';
  for (;;) {
    const { rows } = await target.query<{ id: string }>(
      `SELECT id FROM "TempLogs" WHERE "createdAt" >= $1::timestamp AND id > $2
       ORDER BY id LIMIT ${BATCH_SIZE}`,
      [start, after],
    );
    if (!rows.length) break;
    after = rows[rows.length - 1].id;
    const found = await source.query<{ id: string }>(
      `SELECT id FROM "TempLogs" WHERE id = ANY($1::text[])`,
      [rows.map((r) => r.id)],
    );
    const present = new Set(found.rows.map((r) => r.id));
    gone.push(...rows.filter((r) => !present.has(r.id)).map((r) => r.id));
  }
  if (!gone.length) return [];
  const boundary = await deletionBoundary(target);
  const confirmed = await target.query<{ id: string }>(
    `SELECT id FROM "TempLogs" WHERE id = ANY($1::text[]) AND "createdAt" >= $2::timestamp`,
    [gone, boundary],
  );
  return confirmed.rows.map((r) => r.id);
}

/** รอบเต็ม: โหลดครั้งแรก + เก็บตกแถวที่ถูกแก้/มาช้า + ลบตามเฉพาะของวันนี้ */
export async function reconcileLogs(source: Client, target: Client) {
  let scanned = 0;
  let written = 0;
  let skipped = 0;
  let seen: string | null = null;
  for await (const { rows, diffs } of diffLogs(source, target)) {
    scanned += rows.length;
    for (const row of rows) seen = newer(seen, row.createdAt);
    if (!diffs.length) continue;
    const full = await source.query<LogRow>(
      `SELECT ${quoted} FROM "TempLogs" WHERE id = ANY($1::text[])`,
      [diffs.map((d) => d.id)],
    );
    const missed = await transaction(target, () => upsertLogs(target, full.rows));
    skipped += missed;
    written += full.rows.length - missed;
  }
  const gone = await findDeletedLogs(source, target);
  if (gone.length) {
    await target.query(`DELETE FROM "TempLogs" WHERE id = ANY($1::text[])`, [gone]);
  }
  // บันทึก watermark เมื่อไล่ครบเท่านั้น: ถ้าล้มกลางทาง รอบหน้าจะเริ่มรอบเต็มใหม่
  await saveWatermark(target, seen);
  return { scanned, written, skipped, deleted: gone.length };
}
