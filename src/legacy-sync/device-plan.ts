export const DEVICE_COLUMNS = [
  'id',
  'ward',
  'wardName',
  'hospital',
  'hospitalName',
  'sn',
  'seq',
  'name',
  'maxTemp',
  'minTemp',
  'adjTemp',
  'record',
  'token',
  'serial',
  'online',
  'createdAt',
  'updatedAt',
] as const;

export type DeviceRow = Record<(typeof DEVICE_COLUMNS)[number], any> & {
  id: string;
  sn: string;
  seq: number;
};

export interface DevicePlan {
  /** ลบได้: ต้นทางไม่มีแล้ว และปลายทางไม่มี log ค้าง */
  remove: DeviceRow[];
  /** ต้นทางไม่มีแล้ว แต่ยังมีประวัติในปลายทาง — เก็บไว้ */
  retained: DeviceRow[];
  insert: DeviceRow[];
  update: DeviceRow[];
  /** เขียนไม่ได้เพราะ sn/seq ถูกแถวที่คงอยู่ถือไว้ */
  blocked: { row: DeviceRow; reason: string }[];
  /** ต้องพักค่า seq ชั่วคราวก่อน update (สลับ/เลื่อนเลขกัน) */
  parkSeq: string[];
  /** ต้องพักค่า sn ชั่วคราวก่อน update */
  parkSn: string[];
}

export function changedColumns(a: DeviceRow, b: DeviceRow): string[] {
  return DEVICE_COLUMNS.filter((c) => !Object.is(a[c] ?? null, b[c] ?? null));
}

export function planDevices(
  source: DeviceRow[],
  target: DeviceRow[],
  snWithLogs: Set<string>,
): DevicePlan {
  const sourceIds = new Set(source.map((r) => r.id));
  const targetById = new Map(target.map((r) => [r.id, r]));

  const gone = target.filter((r) => !sourceIds.has(r.id));
  const remove = gone.filter((r) => !snWithLogs.has(r.sn));
  const retained = gone.filter((r) => snWithLogs.has(r.sn));

  let writes = source.filter((r) => {
    const current = targetById.get(r.id);
    return !current || changedColumns(r, current).length > 0;
  });
  const blocked: DevicePlan['blocked'] = [];
  const removed = new Set(remove.map((r) => r.id));

  // แถวที่โดน block จะยังถือค่าเดิมไว้ ทำให้แถวอื่นโดน block ต่อได้ จึงวนจนนิ่ง
  for (;;) {
    const writing = new Set(writes.map((r) => r.id));
    const held = target.filter((r) => !removed.has(r.id) && !writing.has(r.id));
    const heldSn = new Map(held.map((r) => [r.sn, r.id]));
    const heldSeq = new Map(held.map((r) => [r.seq, r.id]));
    const index = writes.findIndex((r) => heldSn.has(r.sn) || heldSeq.has(r.seq));
    if (index === -1) break;
    const row = writes[index];
    const reason = heldSn.has(row.sn)
      ? `sn "${row.sn}" held by device ${heldSn.get(row.sn)}`
      : `seq ${row.seq} held by device ${heldSeq.get(row.seq)}`;
    blocked.push({ row, reason });
    writes = writes.filter((_, i) => i !== index);
  }

  const insert = writes.filter((r) => !targetById.has(r.id));
  const update = writes.filter((r) => targetById.has(r.id));

  const parkSeq = update.filter((r) => targetById.get(r.id).seq !== r.seq).map((r) => r.id);
  // sn cascade ไปทุกแถวใน TempLogs จึงพักเฉพาะตัวที่มีคนรอใช้ค่าเดิมอยู่จริง
  const parkSn = update
    .filter((r) => {
      const old = targetById.get(r.id).sn;
      return old !== r.sn && writes.some((w) => w.id !== r.id && w.sn === old);
    })
    .map((r) => r.id);

  return { remove, retained, insert, update, blocked, parkSeq, parkSn };
}
