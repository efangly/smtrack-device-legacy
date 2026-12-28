/** เพดานแถว log ต่อหนึ่ง response — ตารางมีได้หลักแสนแถวต่อเครื่อง */
export const LOG_ROW_LIMIT = 1000;

export const MAX_PER_PAGE = 100;

/** ค่าที่ไม่ใช่จำนวนเต็มบวกใช้ค่าเริ่มต้น และ `perpage` ไม่เกิน `MAX_PER_PAGE` */
export function parsePagination(page?: string, perpage?: string, defaultPerPage = 10) {
  const positive = (value: string | undefined, fallback: number) => {
    const n = Number.parseInt(value ?? '', 10);
    return n > 0 ? n : fallback;
  };
  return {
    page: positive(page, 1),
    perpage: Math.min(positive(perpage, defaultPerPage), MAX_PER_PAGE),
  };
}

/** `YYYY-MM-DD` ที่มีจริงในปฏิทิน — เช่น 2026-02-30 ไม่ผ่าน */
export function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
