import { Client } from 'pg';

/**
 * สถานะของตัว sync อยู่ใน schema แยก ไม่อยู่ใน Prisma — ใช้ชั่วคราวจนถึง cutover
 * ลบทิ้ง: DROP SCHEMA legacy_sync CASCADE;
 */
export async function ensureState(target: Client): Promise<void> {
  await target.query(`
    CREATE SCHEMA IF NOT EXISTS legacy_sync;
    CREATE TABLE IF NOT EXISTS legacy_sync.state (
      key text PRIMARY KEY,
      value text NOT NULL,
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS legacy_sync.issues (
      kind text NOT NULL,
      key text NOT NULL,
      detail text NOT NULL,
      "firstSeenAt" timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (kind, key)
    );
    CREATE TABLE IF NOT EXISTS legacy_sync.pushed (
      id text PRIMARY KEY,
      "pushedAt" timestamptz NOT NULL DEFAULT now()
    );`);
}

export async function acquireLock(target: Client): Promise<void> {
  const { rows } = await target.query(`SELECT pg_try_advisory_lock(730002) AS locked`);
  if (!rows[0].locked) throw new Error('another legacy-sync instance holds the lock');
}

export async function getState(target: Client, key: string): Promise<string | null> {
  const { rows } = await target.query(`SELECT value FROM legacy_sync.state WHERE key = $1`, [key]);
  return rows[0]?.value ?? null;
}

export async function setState(target: Client, key: string, value: string): Promise<void> {
  await target.query(
    `INSERT INTO legacy_sync.state (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, "updatedAt" = now()`,
    [key, value],
  );
}

export interface Issue {
  kind: string;
  key: string;
  detail: string;
}

export async function replaceIssues(target: Client, kinds: string[], issues: Issue[]) {
  await target.query(
    `DELETE FROM legacy_sync.issues
     WHERE kind = ANY($1) AND NOT (kind || '/' || key) = ANY($2)`,
    [kinds, issues.map((i) => `${i.kind}/${i.key}`)],
  );
  for (const issue of issues) {
    await target.query(
      `INSERT INTO legacy_sync.issues (kind, key, detail) VALUES ($1, $2, $3)
       ON CONFLICT (kind, key) DO UPDATE SET detail = excluded.detail`,
      [issue.kind, issue.key, issue.detail],
    );
  }
}

/** อายุของ heartbeat เป็นวินาที, null = ยังไม่เคยรัน */
export async function heartbeatAge(target: Client): Promise<number | null> {
  const { rows } = await target.query(
    `SELECT extract(epoch FROM now() - "updatedAt")::float8 AS age
     FROM legacy_sync.state WHERE key = 'heartbeat'`,
  );
  return rows[0]?.age ?? null;
}
