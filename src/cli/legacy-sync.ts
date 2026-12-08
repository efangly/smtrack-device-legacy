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
import { acquireLock, ensureState, heartbeatAge, setState } from '../legacy-sync/state';
import { reconcileLogs, syncRecentLogs } from '../legacy-sync/templogs';
import { verify } from '../legacy-sync/verify';

function log(level: 'info' | 'error', msg: string, data: object = {}) {
  process.stdout.write(`${JSON.stringify({ time: new Date(), level, msg, ...data })}\n`);
}

async function notify(text: string): Promise<void> {
  const url = process.env.SLACK_WEBHOOK;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: `[legacy-sync] ${text}` }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    log('error', 'slack notification failed', { error: String(err) });
  }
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
  await notify(text);
  return 1;
}

async function cycle(source: Client, target: Client, full: boolean): Promise<void> {
  const devices = await syncDevices(source, target);
  let recent = await syncRecentLogs(source, target);
  // null = ยังไม่มี watermark (ยังโหลดครั้งแรกไม่ครบ) ต้องใช้รอบเต็ม
  const reconciled = full || !recent ? await reconcileLogs(source, target) : null;
  recent ??= await syncRecentLogs(source, target);
  await setState(target, 'heartbeat', 'ok');
  if (reconciled || devices.inserted || devices.updated || devices.removed) {
    log('info', 'synced', { devices, recent, reconciled });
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
  const source = await connect(sourceUrl, true);
  await ensureState(target);

  try {
    if (mode === '--verify') {
      const report = await verify(source, target);
      log(report.ok ? 'info' : 'error', 'verify', report);
      if (!report.ok) await notify(`verify failed: ${report.errors.length} errors`);
      return report.ok ? 0 : 1;
    }

    await acquireLock(target);
    if (mode === '--once') {
      await cycle(source, target, true);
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
      await cycle(source, target, full);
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
    await Promise.allSettled([source.end(), target.end()]);
  }
}

main()
  .then((code) => process.exit(code))
  .catch(async (err) => {
    // จบด้วย exit 1 ให้ orchestrator restart — ทุกขั้นเขียนซ้ำได้
    log('error', 'legacy-sync failed', { error: err instanceof Error ? err.message : String(err) });
    await notify('stopped with an error, see logs');
    process.exit(1);
  });
