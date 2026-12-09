/**
 * ย้ายประวัติเก่าจาก Mongo เข้า archive บน object storage ทีละเดือน
 *
 *   node dist/cli/legacy-archive.js --from=2025-03 --to=2026-06            เดือนเก่า (to ไม่รวม)
 *   node dist/cli/legacy-archive.js --from=2026-06 --to=2026-12 --export-only   เดือนที่ยังอยู่ใน DB
 *
 * ต่อเดือน (โหมดปกติ): นำเข้าจาก Mongo → export ขึ้น storage → ตรวจไฟล์ → ลบ chunk เก่าออกจาก DB
 * ทำตามลำดับเดือนและหยุดทันทีเมื่อมีเดือนที่ตรวจไม่ผ่าน เพื่อไม่ให้ลบข้อมูลที่ยังไม่มีสำเนา
 * รันซ้ำได้ เดือนที่เสร็จแล้วจะถูกข้าม
 *
 * --export-only: export เดือนที่ข้อมูลยังอยู่ใน TempLogs โดยไม่นำเข้าและไม่ลบ
 * (งานรายเดือนปกติใช้ legacy-archive-monthly.js)
 */
import { ConfigService } from '@nestjs/config';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import { ArchiveExportService } from '../backup/archive-export.service';
import { archiveObjectKey, isMonthString, monthRange, MonthString } from '../backup/archive.util';
import { verifyStoredFile } from '../backup/archive-verify';
import { ObjectStorageService } from '../backup/object-storage.service';
import configuration, { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { backfillRange, countMongo } from '../legacy-sync/backfill';
import { connect } from '../legacy-sync/db';
import { ensureState } from '../legacy-sync/state';

function log(msg: string, data: object = {}) {
  process.stdout.write(`${JSON.stringify({ time: new Date(), msg, ...data })}\n`);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function argument(name: string): string {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!found) throw new Error(`--${name}=YYYY-MM is required`);
  return found.slice(name.length + 3);
}

function monthsBetween(from: string, to: string): MonthString[] {
  if (!isMonthString(from) || !isMonthString(to)) throw new Error('--from/--to must be YYYY-MM');
  const out: MonthString[] = [];
  let [y, m] = from.split('-').map(Number);
  while (`${y}-${String(m).padStart(2, '0')}` < to) {
    out.push(`${y}-${String(m).padStart(2, '0')}` as MonthString);
    if (m === 12) {
      y += 1;
      m = 1;
    } else {
      m += 1;
    }
  }
  if (!out.length) throw new Error('--from must be before --to');
  return out;
}

const iso = (d: Date) => d.toISOString();
const day = (d: Date) => d.toISOString().slice(0, 10);

async function main() {
  const months = monthsBetween(argument('from'), argument('to'));
  const exportOnly = process.argv.includes('--export-only');
  required('ARCHIVE_S3_ACCESS_KEY');

  const config = new ConfigService<AppConfig>(configuration() as any);
  const retentionDays = config.get('archive.retentionDays', { infer: true })!;
  const edge = new Date(Date.now() - retentionDays * 86_400_000);

  const target = await connect(required('DATABASE_URL'), false);
  const mongo = new MongoClient(required('MONGO_BACKUP_URL'), { appName: 'legacy-archive' });
  const prisma = new PrismaService(config);
  const pool = new Pool({ connectionString: required('DATABASE_URL'), max: 2 });
  const storage = new ObjectStorageService(config);
  const exporter = new ArchiveExportService(storage, prisma, config, pool);

  try {
    await mongo.connect();
    await prisma.$connect();
    await ensureState(target);

    for (const month of months) {
      const { from, to } = monthRange(month);
      if (!exportOnly && to > edge) {
        throw new Error(`${month} is inside the retention window; use --export-only`);
      }
      const count = async () =>
        Number(
          (
            await target.query(
              `SELECT count(*) FROM "TempLogs" WHERE "createdAt" >= $1::timestamp AND "createdAt" < $2::timestamp`,
              [iso(from), iso(to)],
            )
          ).rows[0].count,
        );
      const done = await prisma.archiveExport.findUnique({ where: { month: from } });
      const key = archiveObjectKey(month);
      const rowsNow = await count();
      // เดือนที่ export และตรวจไปแล้ว: ในตารางเหลือได้อย่างมากเท่าที่ export ไว้ (เศษของ chunk 30 วัน
      // ที่คาบเกี่ยวสองเดือน) จึงไม่ต้องนำเข้าใหม่ แค่ตรวจไฟล์อีกรอบแล้วลบต่อ
      const alreadyArchived =
        !exportOnly && !!done && (await storage.exists(key)) && rowsNow <= done.rowCount;
      if (alreadyArchived && rowsNow === 0) {
        log('skip, already archived', { month, rows: done.rowCount });
        continue;
      }

      let mongoCount = 0;
      let skippedRows = 0;
      let meta: { rowCount: number; sha256: string };
      if (alreadyArchived) {
        meta = { rowCount: done.rowCount, sha256: done.sha256 };
        log('already archived, verifying file', { month, rowsLeft: rowsNow });
      } else {
        if (!exportOnly) {
          mongoCount = await countMongo(mongo, day(from), day(to));
          if (!mongoCount && !rowsNow) {
            log('skip, no data', { month });
            continue;
          }
          const result = await backfillRange({
            target,
            mongo,
            from: day(from),
            to: day(to),
            resume: false,
            onProgress: (p) => log('progress', { month, ...p }),
          });
          skippedRows = result.skippedRows;
          log('imported', {
            month,
            mongoCount,
            read: result.read,
            written: result.written,
            skippedRows,
          });
          if (result.read !== mongoCount) {
            throw new Error(`${month}: read ${result.read} rows but Mongo counted ${mongoCount}`);
          }
        }

        meta = await exporter.exportMonth(month);
        const inDb = await count();
        if (meta.rowCount !== inDb) {
          throw new Error(`${month}: archive has ${meta.rowCount} rows, database has ${inDb}`);
        }
        if (!exportOnly && meta.rowCount + skippedRows !== mongoCount) {
          throw new Error(
            `${month}: archive ${meta.rowCount} + skipped ${skippedRows} != Mongo ${mongoCount}`,
          );
        }
      }

      // อ่านไฟล์กลับจาก storage จริง: จำนวนบรรทัดและ sha256 ต้องตรงกับที่บันทึกไว้
      if (!(await verifyStoredFile(storage, key, meta))) {
        throw new Error(`${month}: stored file does not match (sha256 or row count)`);
      }
      log('archived', {
        month,
        rows: meta.rowCount,
        skippedRows,
        sha256: meta.sha256.slice(0, 12),
      });
      if (exportOnly) continue;

      // ลบเฉพาะ chunk ที่ทุกแถวเก่ากว่าสิ้นเดือนนี้ — ก่อนลบ ทุกเดือนที่ยังมีแถวค้างอยู่ต้องมี archive
      // และแถวที่เหลือในตารางต้องไม่มากกว่าที่ export ไว้ (ลบ chunk ทำให้จำนวนลดได้อย่างเดียว)
      const older = iso(to);
      const pending = (
        await target.query(
          `SELECT to_char("createdAt", 'YYYY-MM') AS month, count(*)::bigint AS n FROM "TempLogs"
           WHERE "createdAt" < $1::timestamp GROUP BY 1 ORDER BY 1`,
          [older],
        )
      ).rows as { month: string; n: string }[];
      const exported = new Map(
        (
          await target.query(
            `SELECT to_char(month, 'YYYY-MM') AS month, "rowCount" FROM archive_export`,
          )
        ).rows.map((r) => [r.month as string, Number(r.rowCount)]),
      );
      for (const { month: m, n } of pending) {
        if (!exported.has(m) || Number(n) > exported.get(m)!) {
          throw new Error(
            `${month}: month ${m} has ${n} rows in the table but ${exported.get(m) ?? 'no'} archived; not dropping`,
          );
        }
      }
      const dropped = await target.query(
        `SELECT drop_chunks('"TempLogs"', older_than => $1::timestamp) AS chunk`,
        [older],
      );
      log('dropped chunks', { month, chunks: dropped.rowCount, rowsLeftOlder: await count() });
    }
    log('finished', { months: months.length });
  } finally {
    await Promise.allSettled([mongo.close(), prisma.$disconnect(), pool.end(), target.end()]);
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
