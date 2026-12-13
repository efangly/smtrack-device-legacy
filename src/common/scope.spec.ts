import { deviceScope, templogScope } from './scope';

const user = (role: string, tenantId?: string, departmentIds: string[] = []) => ({
  id: 'u',
  name: 'u',
  role,
  tenantId,
  departmentIds,
});

/** `in: []` ของ Prisma ไม่ match แถวไหนเลย */
const NOTHING = { ward: { in: [] } };

describe('deviceScope', () => {
  it('SUPER ไม่จำกัด ส่วน SERVICE เห็นทุกแห่งยกเว้นโรงพยาบาลทดสอบ', () => {
    expect(deviceScope(user('SUPER')).where).toBeNull();
    expect(deviceScope(user('SERVICE')).where).toEqual({ NOT: { hospital: 'HID-DEVELOPMENT' } });
  });

  it.each(['ADMIN', 'LEGACY_ADMIN'])('%s เห็นเฉพาะโรงพยาบาลตัวเอง', (role) => {
    expect(deviceScope(user(role, 'HID-A', ['WID-B1'])).where).toEqual({ hospital: 'HID-A' });
  });

  it.each(['USER', 'LEGACY_USER', 'GUEST', 'LAB_HEAD'])('%s เห็นเฉพาะวอร์ดตัวเอง', (role) => {
    expect(deviceScope(user(role, 'HID-A', ['WID-A1'])).where).toEqual({
      ward: { in: ['WID-A1'] },
    });
  });

  it('ไม่มี tenant หรือ department = ไม่เห็นอะไรเลย', () => {
    expect(deviceScope(user('USER', 'HID-A')).where).toEqual(NOTHING);
    expect(deviceScope(user('ADMIN', undefined, ['WID-A1'])).where).toEqual(NOTHING);
    expect(templogScope(user('ADMIN', '')).where).toEqual({ device: NOTHING });
  });

  it('cache key แยกตามขอบเขต', () => {
    const keys = [
      user('SUPER'),
      user('SERVICE'),
      user('ADMIN', 'A'),
      user('USER', 'A', ['A']),
      user('USER', 'A', ['B']),
    ].map((u) => deviceScope(u).key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
