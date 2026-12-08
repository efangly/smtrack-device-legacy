import { Client } from 'pg';
import { toJson, transaction } from './db';
import { DEVICE_COLUMNS, DevicePlan, DeviceRow, planDevices } from './device-plan';
import { Issue, replaceIssues } from './state';

const quoted = DEVICE_COLUMNS.map((c) => `"${c}"`).join(', ');

export async function readDevices(source: Client, target: Client) {
  // ต้นทางบางตัวอาจไม่มีคอลัมน์ online (ไม่เคยมี migration)
  const { rows } = await source.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'Devices' AND column_name = 'online'`,
  );
  const sourceColumns = rows.length
    ? quoted
    : quoted.replace('"online"', 'NULL::boolean AS "online"');

  const sourceRows = (await source.query<DeviceRow>(`SELECT ${sourceColumns} FROM "Devices"`)).rows;
  const targetRows = (await target.query<DeviceRow>(`SELECT ${quoted} FROM "Devices"`)).rows;

  const ids = new Set(sourceRows.map((r) => r.id));
  const goneSn = targetRows.filter((r) => !ids.has(r.id)).map((r) => r.sn);
  const withLogs = await target.query<{ sn: string }>(
    `SELECT sn FROM unnest($1::text[]) AS sn
     WHERE EXISTS (SELECT 1 FROM "TempLogs" t WHERE t."mcuId" = sn)`,
    [goneSn],
  );
  return { sourceRows, targetRows, snWithLogs: new Set(withLogs.rows.map((r) => r.sn)) };
}

export function deviceIssues(plan: DevicePlan): Issue[] {
  return [
    ...plan.retained.map((r) => ({
      kind: 'device_retained',
      key: r.id,
      detail: `sn "${r.sn}" deleted in source but still has logs`,
    })),
    ...plan.blocked.map(({ row, reason }) => ({
      kind: 'device_blocked',
      key: row.id,
      detail: `sn "${row.sn}": ${reason}`,
    })),
  ];
}

export async function syncDevices(source: Client, target: Client) {
  const { sourceRows, targetRows, snWithLogs } = await readDevices(source, target);
  // ต้นทางว่างทั้งตาราง = เกือบแน่ว่าต่อผิด DB อย่าลบตาม
  if (sourceRows.length === 0 && targetRows.length > 0) {
    throw new Error('source "Devices" is empty but target is not; refusing to sync');
  }
  const plan = planDevices(sourceRows, targetRows, snWithLogs);

  await transaction(target, async () => {
    if (plan.remove.length) {
      await target.query(`DELETE FROM "Devices" WHERE id = ANY($1::text[])`, [
        plan.remove.map((r) => r.id),
      ]);
    }
    if (plan.parkSeq.length) {
      await target.query(`UPDATE "Devices" SET seq = -seq - 1000000000 WHERE id = ANY($1)`, [
        plan.parkSeq,
      ]);
    }
    if (plan.parkSn.length) {
      await target.query(`UPDATE "Devices" SET sn = 'sync-parked:' || id WHERE id = ANY($1)`, [
        plan.parkSn,
      ]);
    }
    if (plan.update.length) {
      const set = DEVICE_COLUMNS.filter((c) => c !== 'id')
        .map((c) => `"${c}" = n."${c}"`)
        .join(', ');
      await target.query(
        `UPDATE "Devices" d SET ${set}
         FROM json_populate_recordset(NULL::"Devices", $1::json) n WHERE d.id = n.id`,
        [toJson(plan.update)],
      );
    }
    if (plan.insert.length) {
      await target.query(
        `INSERT INTO "Devices" (${quoted})
         SELECT ${quoted} FROM json_populate_recordset(NULL::"Devices", $1::json)`,
        [toJson(plan.insert)],
      );
    }
    await replaceIssues(target, ['device_retained', 'device_blocked'], deviceIssues(plan));
  });

  return {
    inserted: plan.insert.length,
    updated: plan.update.length,
    removed: plan.remove.length,
    retained: plan.retained.length,
    blocked: plan.blocked.length,
  };
}
