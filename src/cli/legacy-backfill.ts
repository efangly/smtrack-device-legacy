/**
 * เติมประวัติ TempLogs จาก Mongo backup (collection templogs) — อ่าน Mongo อย่างเดียว
 *
 *   node dist/cli/legacy-backfill.js --from=2026-06-01 --to=2026-12-08 [--dry-run]
 *
 * ช่วงเป็นวันที่เวลาไทยแบบ [from, to) โดย `to` ต้องไม่เกินวันแรกที่ตัว sync คัดลอกจาก Postgres
 * หยุดกลางทางแล้วรันคำสั่งเดิมซ้ำได้ จะทำต่อจากจุดเดิม
 * ช่วงที่เก่าเกิน retention ใช้ legacy-archive.js แทน (นำเข้า → export → ลบออกจาก DB)
 */
import { MongoClient } from 'mongodb';
import { backfillRange } from '../legacy-sync/backfill';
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
  if (!found) throw new Error(`--${name}=YYYY-MM-DD is required`);
  return found.slice(name.length + 3);
}

async function main() {
  const from = argument('from');
  const to = argument('to');
  const dryRun = process.argv.includes('--dry-run');
  const target = await connect(required('DATABASE_URL'), dryRun);
  const mongo = new MongoClient(required('MONGO_BACKUP_URL'), { appName: 'legacy-backfill' });
  await mongo.connect();
  try {
    if (!dryRun) await ensureState(target);
    const result = await backfillRange({
      target,
      mongo,
      from,
      to,
      dryRun,
      onProgress: (info) => log('progress', info),
    });
    log(dryRun ? 'dry run done' : 'done', { from, to, ...result });
  } finally {
    await Promise.allSettled([mongo.close(), target.end()]);
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
