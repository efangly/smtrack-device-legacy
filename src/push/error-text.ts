/** ต่อ broker ไม่ได้บน host ที่มีหลาย IP ได้ `AggregateError` ที่ message ว่าง จึงต้องดู code ด้วย */
export function errorText(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  return err.message || (err as NodeJS.ErrnoException).code || err.name;
}
