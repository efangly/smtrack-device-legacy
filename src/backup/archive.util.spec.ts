import {
  ARCHIVE_KEY_PATTERN,
  archiveObjectKey,
  isMonthString,
  metaObjectKey,
  monthRange,
  MonthString,
} from './archive.util';

describe('archive.util', () => {
  it.each(['2026-01', '2026-12'])('รับรูปแบบเดือนที่ถูกต้อง (%s)', (m) => {
    expect(isMonthString(m)).toBe(true);
  });

  it.each(['2026-00', '2026-13', '2026-1', '202601', 'abcd-ef', ''])(
    'ปฏิเสธรูปแบบที่ผิด (%s)',
    (m) => {
      expect(isMonthString(m)).toBe(false);
    },
  );

  it('สร้าง object key ตามโครงสร้างที่ตกลงไว้', () => {
    expect(archiveObjectKey('2026-03' as MonthString)).toBe(
      'temp-logs/2026/03/temp-logs-2026-03.csv.gz',
    );
    expect(metaObjectKey('2026-03' as MonthString)).toBe(
      'temp-logs/2026/03/temp-logs-2026-03.meta.json',
    );
  });

  it('regex ที่ใช้ list ดึงเดือนกลับออกมาจาก key ได้', () => {
    const key = archiveObjectKey('2026-03' as MonthString);
    expect(key.match(ARCHIVE_KEY_PATTERN)?.[1]).toBe('2026-03');
    // ไฟล์ meta ต้องไม่ถูกนับเป็นไฟล์ archive
    expect(metaObjectKey('2026-03' as MonthString).match(ARCHIVE_KEY_PATTERN)).toBeNull();
  });

  it('ขอบเดือนเป็น UTC เสมอ ไม่ขึ้นกับ TZ ของเครื่อง', () => {
    const { from, to } = monthRange('2026-02' as MonthString);
    expect(from.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(to.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });

  it('ข้ามปีได้ถูกต้อง', () => {
    const { from, to } = monthRange('2026-12' as MonthString);
    expect(from.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(to.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
