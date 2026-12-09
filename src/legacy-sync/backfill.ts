import { MongoClient, ObjectId } from 'mongodb';
import { Client } from 'pg';
import { LOG_COLUMNS } from '../backup/archive-export.service';
import { toJson, transaction } from './db';
import { bangkokDayStart, toTempLog } from './mongo-mapper';
import { getState, setState } from './state';
import { BATCH_SIZE } from './templogs';

const quoted = LOG_COLUMNS.map((c) => `"${c}"`).join(', ');

type Row = ReturnType<typeof toTempLog>;
export interface Skipped {
  sn: string;
  count: number;
  from: string;
  to: string;
}
export interface BackfillResult {
  read: number;
  written: number;
  skippedRows: number;
  skippedSn: Skipped[];
}
export interface BackfillOptions {
  target: Client;
  mongo: MongoClient;
  /** วันที่เวลาไทย [from, to) แบบ YYYY-MM-DD */
  from: string;
  to: string;
  dryRun?: boolean;
  /** true = ทำต่อจาก checkpoint, false = อ่านใหม่ทั้งช่วง (แถวที่มีแล้วจะถูกข้ามด้วย ON CONFLICT) */
  resume?: boolean;
  onProgress?: (info: { read: number; written: number; at: string }) => void;
}

/** แถวจาก Postgres เก่ามี id เป็น UUIDv4 ส่วนแถวที่ backfill เป็น v5 */
export async function assertBeforeSyncedData(target: Client, from: string, to: string) {
  const { rows } = await target.query(
    `SELECT "createdAt"::text AS at FROM "TempLogs"
     WHERE "createdAt" >= $1::date AND "createdAt" < $2::date AND substr(id, 15, 1) = '4' LIMIT 1`,
    [from, to],
  );
  if (rows.length) {
    throw new Error(
      `range overlaps data synced from Postgres (${rows[0].at}); use an earlier --to`,
    );
  }
}

/** จำนวนเอกสารใน Mongo ของช่วงวันที่เวลาไทย [from, to) — ใช้เทียบกับจำนวนที่นำเข้า */
export async function countMongo(mongo: MongoClient, from: string, to: string): Promise<number> {
  return mongo
    .db()
    .collection('templogs')
    .countDocuments(
      {
        _id: {
          $gte: ObjectId.createFromTime(bangkokDayStart(from).getTime() / 1000),
          $lt: ObjectId.createFromTime(bangkokDayStart(to).getTime() / 1000),
        },
      },
      { maxTimeMS: 600_000 },
    );
}

async function insert(target: Client, rows: Row[]): Promise<number> {
  const result = await target.query(
    `INSERT INTO "TempLogs" (${quoted})
     SELECT ${quoted} FROM json_populate_recordset(NULL::"TempLogs", $1::json)
     ON CONFLICT ("id", "createdAt") DO NOTHING`,
    [toJson(rows)],
  );
  return result.rowCount ?? 0;
}

export async function backfillRange(opts: BackfillOptions): Promise<BackfillResult> {
  const { target, mongo, from, to, dryRun = false, resume = true } = opts;
  const start = bangkokDayStart(from);
  const end = bangkokDayStart(to);
  if (start >= end) throw new Error('--from must be before --to');

  await assertBeforeSyncedData(target, from, to);
  const sns = new Set<string>(
    (await target.query('SELECT sn FROM "Devices"')).rows.map((r) => r.sn),
  );
  if (!sns.size) throw new Error('target "Devices" is empty; run legacy-sync first');

  const checkpoint = `backfill.mongo.${from}.${to}`;
  const after = dryRun || !resume ? null : await getState(target, checkpoint);
  const range = {
    $lt: ObjectId.createFromTime(end.getTime() / 1000),
    ...(after
      ? { $gt: new ObjectId(after) }
      : { $gte: ObjectId.createFromTime(start.getTime() / 1000) }),
  };
  const cursor = mongo
    .db()
    .collection('templogs')
    .find({ _id: range }, { sort: { _id: 1 }, batchSize: BATCH_SIZE });

  const skipped = new Map<string, Skipped>();
  const result: BackfillResult = { read: 0, written: 0, skippedRows: 0, skippedSn: [] };
  let rows: Row[] = [];
  let last = '';
  let reportedAt = Date.now();

  const flush = async () => {
    if (!last) return;
    if (!dryRun) {
      await transaction(target, async () => {
        if (rows.length) result.written += await insert(target, rows);
        for (const [sn, s] of skipped) {
          await target.query(
            `INSERT INTO legacy_sync.issues (kind, key, detail) VALUES ('backfill_orphan', $1, $2)
             ON CONFLICT (kind, key) DO UPDATE SET detail = excluded.detail`,
            [
              `${from}:${after ?? 'start'}:${sn}`,
              `${s.count} rows ${s.from}..${s.to} (sn not in Devices)`,
            ],
          );
        }
        await setState(target, checkpoint, last);
      });
    }
    rows = [];
  };

  for await (const doc of cursor) {
    const row = toTempLog(doc);
    result.read++;
    last = doc._id.toHexString();
    if (sns.has(row.mcuId)) {
      rows.push(row);
    } else {
      const s = skipped.get(row.mcuId) ?? {
        sn: row.mcuId,
        count: 0,
        from: row.createdAt,
        to: row.createdAt,
      };
      s.count++;
      s.to = row.createdAt;
      skipped.set(row.mcuId, s);
    }
    if (rows.length >= BATCH_SIZE) await flush();
    if (opts.onProgress && Date.now() - reportedAt > 30_000) {
      reportedAt = Date.now();
      opts.onProgress({ read: result.read, written: result.written, at: row.createdAt });
    }
  }
  await flush();
  result.skippedSn = [...skipped.values()];
  result.skippedRows = result.skippedSn.reduce((a, s) => a + s.count, 0);
  return result;
}
