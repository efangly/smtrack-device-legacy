/**
 * sync ทางเดียวจาก DB ของระบบเก่า (SOURCE_DATABASE_URL) มา DB นี้ (DATABASE_URL)
 *
 *   node dist/cli/legacy-sync.js            รันต่อเนื่อง
 *   node dist/cli/legacy-sync.js --once     sync ครบหนึ่งรอบแล้วจบ (ใช้ตอน cutover)
 *   node dist/cli/legacy-sync.js --verify   เทียบสองฝั่ง ไม่เขียนอะไร
 *   node dist/cli/legacy-sync.js --health   ตรวจ heartbeat ของตัวที่รันอยู่
 *
 * ตั้งใจไม่โหลด .env เอง เพื่อไม่ให้เผลอรันใส่ DB จริง — ในเครื่องใช้ node --env-file=<file>
 *
 * ⚠️ ห้ามรันหลังระบบใหม่เริ่มรับข้อมูลจริงแล้ว: แถวที่ระบบใหม่เขียนเองจะถูกมองว่าถูกลบที่ต้นทาง
 */
import { Client } from 'pg';
import { assertDifferentDatabases, connect } from '../legacy-sync/db';
import { syncDevices } from '../legacy-sync/devices';
import { Publisher, pushAlerts } from '../legacy-sync/push';
import { acquireLock, ensureState, heartbeatAge, setState } from '../legacy-sync/state';
import { reconcileLogs, syncRecentLogs } from '../legacy-sync/templogs';
import { verify } from '../legacy-sync/verify';
import { AlertPublisher } from '../push/alert-publisher';
import { errorText } from '../push/error-text';
import { pushConfig } from '../push/push-config';

function log(level: 'info' | 'error', msg: string, data: object = {}) {
  process.stdout.write(`${JSON.stringify({ time: new Date(), level, msg, ...data })}\n`);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function seconds(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!(value > 0)) throw new Error(`${name} must be a positive number`);
  return value;
}

async function health(target: Client): Promise<number> {
  const limit = seconds('LEGACY_SYNC_STALE_SECONDS', 300);
  const age = await heartbeatAge(target);
  if (age !== null && age <= limit) return 0;
  const text = age === null ? 'no heartbeat yet' : `heartbeat is ${Math.round(age)}s old`;
  log('error', text);
  return 1;
}

async function cycle(
  source: Client,
  target: Client,
  full: boolean,
  publisher: Publisher | null,
): Promise<void> {
  const devices = await syncDevices(source, target);
  let recent = await syncRecentLogs(source, target);
  // null = ยังไม่มี watermark (ยังโหลดครั้งแรกไม่ครบ) ต้องใช้รอบเต็ม
  const reconciled = full || !recent ? await reconcileLogs(source, target) : null;
  recent ??= await syncRecentLogs(source, target);
  const pushed = publisher ? await push(target, publisher) : 0;
  await setState(target, 'heartbeat', 'ok');
  if (reconciled || pushed || devices.inserted || devices.updated || devices.removed) {
    log('info', 'synced', { devices, recent, reconciled, pushed });
  }
}

/** push พลาดต้องไม่หยุดการ sync ข้อมูล — แถวที่ยังไม่ได้ส่งจะถูกลองใหม่รอบหน้า */
async function push(target: Client, publisher: Publisher): Promise<number> {
  try {
    return await pushAlerts(target, publisher);
  } catch (err) {
    log('error', 'alert push failed', { error: errorText(err) });
    return 0;
  }
}

async function main(): Promise<number> {
  const mode = process.argv[2] ?? '--loop';
  if (!['--loop', '--once', '--verify', '--health'].includes(mode)) {
    throw new Error(`unknown argument ${mode}`);
  }
  const targetUrl = required('DATABASE_URL');
  const target = await connect(targetUrl, false);
  if (mode === '--health') {
    await ensureState(target);
    const code = await health(target);
    await target.end();
    return code;
  }

  const sourceUrl = required('SOURCE_DATABASE_URL');
  assertDifferentDatabases(sourceUrl, targetUrl);
  const config = pushConfig(process.env);
  const publisher = config && new AlertPublisher(config);
  const source = await connect(sourceUrl, true);
  await ensureState(target);

  try {
    if (mode === '--verify') {
      const report = await verify(source, target);
      log(report.ok ? 'info' : 'error', 'verify', report);
      return report.ok ? 0 : 1;
    }

    await acquireLock(target);
    if (mode === '--once') {
      await cycle(source, target, true, publisher);
      return 0;
    }

    const fastMs = seconds('LEGACY_SYNC_INTERVAL_SECONDS', 10) * 1000;
    const fullMs = seconds('LEGACY_SYNC_RECONCILE_SECONDS', 300) * 1000;
    let stopping = false;
    let wake: () => void = () => undefined;
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.once(signal, () => {
        stopping = true;
        wake();
      });
    }
    let lastFull = 0;
    while (!stopping) {
      const full = Date.now() - lastFull >= fullMs;
      await cycle(source, target, full, publisher);
      if (full) lastFull = Date.now();
      if (stopping) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, fastMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    return 0;
  } finally {
    await Promise.allSettled([source.end(), target.end(), publisher?.close()]);
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    // จบด้วย exit 1 ให้ orchestrator restart — ทุกขั้นเขียนซ้ำได้
    log('error', 'legacy-sync failed', { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  });
