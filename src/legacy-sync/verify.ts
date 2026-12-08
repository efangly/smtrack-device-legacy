import { Client } from 'pg';
import { DATA_TIMEZONE } from '../common/constants/timezone';
import { changedColumns, planDevices } from './device-plan';
import { readDevices } from './devices';
import { diffLogs, findDeletedLogs } from './templogs';

/** แถวที่ใหม่กว่านี้อาจยังไม่ทัน sync ไม่นับเป็นความผิดพลาด */
const GRACE = '2 minutes';

export interface VerifyReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/** อ่านอย่างเดียวทั้งสองฝั่ง — ไม่พิมพ์ค่าในแถว (มี token ของอุปกรณ์) พิมพ์แค่ id กับชื่อฟิลด์ */
export async function verify(source: Client, target: Client): Promise<VerifyReport> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const { sourceRows, targetRows, snWithLogs } = await readDevices(source, target);
  const plan = planDevices(sourceRows, targetRows, snWithLogs);
  const byId = new Map(targetRows.map((r) => [r.id, r]));
  for (const row of plan.insert) errors.push(`device ${row.id}: missing`);
  for (const row of plan.update) {
    errors.push(`device ${row.id}: differs in ${changedColumns(row, byId.get(row.id)).join(',')}`);
  }
  for (const row of plan.remove) errors.push(`device ${row.id}: should have been deleted`);
  for (const row of plan.retained) warnings.push(`device ${row.id}: deleted in source, retained`);
  for (const { row, reason } of plan.blocked) errors.push(`device ${row.id}: ${reason}`);

  const { rows } = await target.query(
    `SELECT ((now() AT TIME ZONE '${DATA_TIMEZONE}') - interval '${GRACE}')::text AS cutoff`,
  );
  const cutoff: string = rows[0].cutoff;
  const hours = new Map<string, { missing: number; changed: number }>();
  let scanned = 0;
  for await (const batch of diffLogs(source, target)) {
    scanned += batch.rows.length;
    for (const diff of batch.diffs) {
      if (diff.createdAt > cutoff) continue;
      const hour = diff.createdAt.slice(0, 13);
      const count = hours.get(hour) ?? { missing: 0, changed: 0 };
      count[diff.state]++;
      hours.set(hour, count);
    }
  }
  for (const [hour, count] of [...hours].sort()) {
    errors.push(`logs ${hour}:00: ${count.missing} missing, ${count.changed} changed`);
  }
  const extra = await findDeletedLogs(source, target);
  if (extra.length) errors.push(`logs: ${extra.length} rows today exist only in target`);
  warnings.push(`logs scanned in source: ${scanned}`);

  return { ok: errors.length === 0, errors, warnings };
}
