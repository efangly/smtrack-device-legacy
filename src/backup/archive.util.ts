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
