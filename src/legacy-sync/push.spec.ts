import { Client } from 'pg';
import { PUSH_BATCH_SIZE, pushAlerts } from './push';

const row = (id: string) => ({
  id,
  sn: 'SN-001',
  message: 'alert',
  probe: null,
  name: 'box',
  hospital: 'HID-1',
  ward: 'WID-1',
});

function fakeDb(batches: ReturnType<typeof row>[][]) {
  const marked: string[] = [];
  const query = jest.fn(async (sql: string, params?: string[][]) => {
    if (sql.startsWith('SELECT')) return { rows: batches.shift() ?? [] };
    if (sql.startsWith('INSERT')) marked.push(...params![0]);
    return { rows: [] };
  });
  return { db: { query } as unknown as Client, marked };
}

describe('pushAlerts', () => {
  it('ส่งจนหมดทุก batch แล้วจด id', async () => {
    const full = Array.from({ length: PUSH_BATCH_SIZE }, (_, i) => row(`a${i}`));
    const { db, marked } = fakeDb([full, [row('b')]]);
    const publish = jest.fn().mockResolvedValue(undefined);

    await expect(pushAlerts(db, { publish })).resolves.toBe(PUSH_BATCH_SIZE + 1);
    expect(publish).toHaveBeenCalledTimes(2);
    expect(marked).toHaveLength(PUSH_BATCH_SIZE + 1);
  });

  it('publish พลาดต้องไม่จด id เพื่อให้รอบหน้าส่งใหม่', async () => {
    const { db, marked } = fakeDb([[row('a')]]);
    const publish = jest.fn().mockRejectedValue(new Error('broker down'));

    await expect(pushAlerts(db, { publish })).rejects.toThrow('broker down');
    expect(marked).toEqual([]);
  });
});
