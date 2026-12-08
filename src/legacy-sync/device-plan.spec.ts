import { DeviceRow, planDevices } from './device-plan';

const device = (id: string, sn: string, seq: number, name = 'n') =>
  ({ id, sn, seq, name }) as DeviceRow;
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('planDevices', () => {
  it('inserts, updates and ignores unchanged rows', () => {
    const plan = planDevices(
      [device('a', 'A', 1, 'new'), device('b', 'B', 2), device('c', 'C', 3)],
      [device('a', 'A', 1), device('b', 'B', 2)],
      new Set(),
    );
    expect(ids(plan.insert)).toEqual(['c']);
    expect(ids(plan.update)).toEqual(['a']);
    expect(plan.parkSeq).toEqual([]);
  });

  it('removes a deleted device only when it has no logs', () => {
    const plan = planDevices([], [device('a', 'A', 1), device('b', 'B', 2)], new Set(['B']));
    expect(ids(plan.remove)).toEqual(['a']);
    expect(ids(plan.retained)).toEqual(['b']);
  });

  it('parks swapped sn and seq', () => {
    const plan = planDevices(
      [device('a', 'B', 2), device('b', 'A', 1)],
      [device('a', 'A', 1), device('b', 'B', 2)],
      new Set(),
    );
    expect(plan.parkSn).toEqual(['a', 'b']);
    expect(plan.parkSeq).toEqual(['a', 'b']);
    expect(plan.blocked).toEqual([]);
  });

  it('blocks rows that collide with a retained device, including dependants', () => {
    const plan = planDevices(
      // x ใช้ sn ของตัวที่เก็บค้าง, y ต้องการ sn ที่ x จะปล่อยก็ต่อเมื่อ x เขียนได้
      [device('x', 'OLD', 2), device('y', 'X', 3)],
      [device('old', 'OLD', 1), device('x', 'X', 2)],
      new Set(['OLD']),
    );
    expect(plan.blocked.map((b) => b.row.id)).toEqual(['x', 'y']);
    expect(plan.insert).toEqual([]);
    expect(plan.update).toEqual([]);
  });
});
