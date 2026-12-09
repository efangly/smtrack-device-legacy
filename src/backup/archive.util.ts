export type MonthString = `${number}-${number}` & string; // "YYYY-MM"

const MONTH_FORMAT = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonthString(value: string): value is MonthString {
  return MONTH_FORMAT.test(value);
}

/** โครงสร้าง key บน MinIO/S3: temp-logs/2026/01/temp-logs-2026-01.csv.gz */
export function archiveObjectKey(month: MonthString): string {
  const [y, m] = month.split('-');
  return `temp-logs/${y}/${m}/temp-logs-${month}.csv.gz`;
}

export function metaObjectKey(month: MonthString): string {
  return archiveObjectKey(month).replace(/\.csv\.gz$/, '.meta.json');
}

/** prefix ที่ใช้ list ไฟล์ archive ทั้งหมด */
export const ARCHIVE_PREFIX = 'temp-logs/';

/** regex ดึงเดือนออกจาก object key ตอน list */
export const ARCHIVE_KEY_PATTERN = /temp-logs-(\d{4}-\d{2})\.csv\.gz$/;

/**
 * ขอบเขตเวลาของเดือนนั้นแบบ [from, to)
 *
 * ใช้ Date.UTC เพราะคอลัมน์ "createdAt" เป็น `timestamp without time zone` — ค่า Date ที่ส่ง
 * เข้า query จะถูกอ่านเป็น UTC ตรง ๆ ถ้าสร้างด้วย `new Date(y, m, 1)` (local time) ขอบเดือน
 * จะเลื่อนไป 7 ชั่วโมงบนเครื่องที่ TZ=Asia/Bangkok แล้วข้อมูลต้นเดือน/ปลายเดือนจะตกหล่น
 */
export function monthRange(month: MonthString): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number);
  return {
    from: new Date(Date.UTC(y, m - 1, 1)),
    to: new Date(Date.UTC(y, m, 1)),
  };
}

/**
 * เดือนก่อนหน้าของ `now` ตามเวลาไทย
 *
 * `createdAt` เก็บเวลาไทยที่ติดป้าย UTC (+7 ชม.จาก UTC จริง) เดือนจึงต้องนับตามเวลาไทย
 * ไม่งั้นช่วง 00:00–07:00 ของวันที่ 1 จะได้เดือนผิด
 */
export function previousMonth(now: Date = new Date()): MonthString {
  const bangkok = new Date(now.getTime() + 7 * 3600_000);
  const d = new Date(Date.UTC(bangkok.getUTCFullYear(), bangkok.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7) as MonthString;
}

/** เดือนปัจจุบันตามเวลาไทย (YYYY-MM) */
export function currentMonth(now: Date = new Date()): MonthString {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 7) as MonthString;
}
