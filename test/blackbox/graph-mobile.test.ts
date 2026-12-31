import { Client } from 'pg';
import { call, database, insertLog, reset, stable, thaiNow } from './helpers';

let db: Client;
beforeAll(async () => {
  db = await database();
  await reset(db);
  // ต้นชั่วโมงเมื่อ 2 ชั่วโมงก่อน ให้จุดที่ห่างกันไม่กี่นาทีตก bucket เดียวกันเสมอ
  const hour = Math.floor(thaiNow().getTime() / 3600_000) * 3600_000 - 2 * 3600_000;
  let n = 0;
  for (const sn of ['SN-A', 'TMS-1']) {
    for (const minute of [1, 2, 3, 4, 5, 6, 7, 20, 40]) {
      await insertLog(db, {
        id: `g${n++}`,
        sn,
        at: new Date(hour + minute * 60_000),
        temp: minute,
        probe: minute % 2 ? '1' : '2',
        alert: minute === 7,
        message: minute === 7 ? 'hot' : undefined,
      });
      await insertLog(db, {
        id: `r${n++}`,
        sn,
        at: new Date(Date.UTC(2026, 2, 5, 10, minute)),
        temp: minute,
        alert: minute === 40,
      });
    }
  }
  for (let i = 0; i < 25; i++) {
    await insertLog(db, {
      id: `m${i}`,
      sn: 'SN-B',
      at: thaiNow(-(i + 1) * 1000),
      alert: true,
      message: `alert ${i}`,
    });
  }
});
afterAll(() => db.end());

describe('graph', () => {
  it.each([
    'sn=SN-A&filter=day',
    'sn=SN-A&filter=week',
    'sn=SN-A&filter=month',
    'sn=TMS-1&filter=week',
    'sn=SN-A&filter=2026-03-05,2026-03-05',
    'sn=TMS-1&filter=2026-03-01,2026-03-31',
    'sn=missing&filter=day',
    'sn=SN-A',
    'filter=day',
    '',
    'sn=SN-A&filter=year',
    'sn=SN-A&filter=2026-02-30,2026-03-01',
    'sn=SN-A&filter=day&sn=SN-B',
  ])('?%s', async (query) => {
    expect(stable(await call('GET', `/graph?${query}`))).toMatchSnapshot();
  });

  it('returns bucket times as stored', async () => {
    const res = await call('GET', '/graph?sn=SN-A&filter=2026-03-05,2026-03-05');
    expect(res.body.data.map((p: any) => p.time)).toMatchSnapshot();
  });

  it.each(['2026-03-05', '2026-03-06', '2026-02-30', 'today'])('daily %s', async (date) => {
    const res = await call('GET', `/graph/${date}`);
    if (Array.isArray(res.body.data)) {
      res.body.data.sort((a: any, b: any) => a.sn.localeCompare(b.sn));
    }
    expect(res).toMatchSnapshot();
  });

  it('daily is narrowed by scope', async () => {
    const who = { role: 'LEGACY_USER', departmentIds: ['W2'] };
    expect(await call('GET', '/graph/2026-03-05', { who })).toMatchSnapshot();
  });
});

describe('mobile', () => {
  it.each([
    '/mobile',
    '/mobile?device=SN-B',
    '/mobile?device=missing',
    '/mobile/notifications?perpage=3&page=2',
    '/mobile/notifications?device=SN-A',
    '/mobile/notifications',
    '/mobile/W2',
    '/mobile/nowhere',
  ])('%s', async (path) => {
    expect(stable(await call('GET', path))).toMatchSnapshot();
  });
});
