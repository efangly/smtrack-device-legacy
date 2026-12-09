/**
 * งานรายเดือนของ archive (ไม่ต้องใช้ Mongo) รันเป็น k8s CronJob
 *
 *   node dist/cli/legacy-archive-monthly.js --previous-month   export เดือนที่แล้ว แล้วอ่านไฟล์กลับมาตรวจ
 *   node dist/cli/legacy-archive-monthly.js --check            ทุกเดือนที่จบแล้วและยังมีแถวในตารางต้องมี archive
 *
 * exit 1 เมื่อไม่ผ่าน ให้ CronJob ล้มเป็นสัญญาณเตือน (ไม่มีช่องทางแจ้งเตือนอื่น)
 * ไม่ลบข้อมูลเอง: การลบเป็นหน้าที่ของ retention policy ใน DB (60 วัน) เท่านั้น
 */
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { ArchiveExportService } from '../backup/archive-export.service';
import { verifyStoredFile } from '../backup/archive-verify';
import { archiveObjectKey, currentMonth, monthRange, previousMonth } from '../backup/archive.util';
import { ObjectStorageService } from '../backup/object-storage.service';
import configuration, { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';

function log(msg: string, data: object = {}) {
  process.stdout.write(`${JSON.stringify({ time: new Date(), msg, ...data })}\n`);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main(): Promise<number> {
  const mode = process.argv.includes('--previous-month')
    ? 'export'
    : process.argv.includes('--check')
      ? 'check'
      : null;
  if (!mode) throw new Error('use --previous-month or --check');
  required('DATABASE_URL');
  required('ARCHIVE_S3_ACCESS_KEY');

  const config = new ConfigService<AppConfig>(configuration() as any);
  const prisma = new PrismaService(config);
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const storage = new ObjectStorageService(config);
  try {
    await prisma.$connect();

    if (mode === 'export') {
      const month = previousMonth();
      const { from } = monthRange(month);
      const meta = await new ArchiveExportService(storage, prisma, config, pool).exportMonth(month);
      if (!(await verifyStoredFile(storage, archiveObjectKey(month), meta))) {
        throw new Error(`${month}: stored file does not match (sha256 or row count)`);
      }
      const row = await prisma.archiveExport.findUnique({ where: { month: from } });
      log('exported', {
        month,
        rows: meta.rowCount,
        sha256: meta.sha256.slice(0, 12),
        recorded: !!row,
      });
      return 0;
    }

    // --check: เดือนที่จบแล้วและยังมีแถวในตาราง ต้องมี archive และไฟล์ต้องอยู่จริง
    const now = currentMonth();
    const inTable = (
      await pool.query(
        `SELECT to_char("createdAt", 'YYYY-MM') AS month, count(*)::bigint AS n
         FROM "TempLogs" GROUP BY 1 ORDER BY 1`,
      )
    ).rows as { month: string; n: string }[];
    const problems: string[] = [];
    for (const { month, n } of inTable) {
      if (month >= now) continue;
      const { from } = monthRange(month as never);
      const done = await prisma.archiveExport.findUnique({ where: { month: from } });
      if (!done) problems.push(`${month}: ${n} rows in table, not archived`);
      else if (Number(n) > done.rowCount) {
        problems.push(`${month}: ${n} rows in table, archive has only ${done.rowCount}`);
      } else if (!(await storage.exists(archiveObjectKey(month as never)))) {
        problems.push(`${month}: recorded in archive_export but the file is missing`);
      }
    }
    log(problems.length ? 'check failed' : 'check ok', { months: inTable.length, problems });
    return problems.length ? 1 : 0;
  } finally {
    await Promise.allSettled([prisma.$disconnect(), pool.end()]);
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
