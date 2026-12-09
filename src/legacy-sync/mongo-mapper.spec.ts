import { ObjectId } from 'mongodb';
import { bangkokDayStart, toTempLog } from './mongo-mapper';

describe('mongo templog mapping', () => {
  const id = ObjectId.createFromTime(Date.parse('2026-12-07T17:00:05Z') / 1000);

  it('takes the time from _id, not from the document', () => {
    const row = toTempLog({ _id: id, mcuId: 'A', createdAt: new Date('2020-01-01') });
    expect(row.createdAt).toBe('2026-12-08T00:00:05.000');
    expect(row.updatedAt).toBe(row.createdAt);
  });

  it('gives the same id on every run and fills defaults', () => {
    const row = toTempLog({ _id: id, mcuId: 'A', message: null, tempValue: 1.5 });
    expect(row.id).toBe(toTempLog({ _id: id }).id);
    expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(row).toMatchObject({ tempValue: 1.5, realValue: 0, message: null, door: false });
  });

  it('converts a Bangkok day to a UTC instant', () => {
    expect(bangkokDayStart('2026-12-08').toISOString()).toBe('2026-12-07T17:00:00.000Z');
    expect(() => bangkokDayStart('2026-12')).toThrow('invalid date');
  });
});
