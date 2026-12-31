import { createServer, type Server } from 'node:http';
import { Client } from 'pg';
import {
  broker,
  call,
  database,
  deviceToken,
  insertLog,
  reset,
  stable,
  thaiNow,
  until,
} from './helpers';

let db: Client;
let slack: Server;
const slackMessages: string[] = [];

beforeAll(async () => {
  db = await database();
  slack = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      slackMessages.push(body);
      res.end();
    });
  }).listen(18099);
});
beforeEach(() => reset(db));
afterAll(async () => {
  slack.close();
  await db.end();
});

const log = { mcuId: ' P1 ', status: 'xx110', tempValue: 4.5, realValue: 4, date: '2026-01-01' };
const post = (body: unknown, sn = 'SN-A', path = '/templog') =>
  call('POST', path, { token: deviceToken(sn), body });

describe('device ingest', () => {
  it('stores a log with flags decoded from status', async () => {
    const res = await post({ ...log, time: '10:00:00', isAlert: true, id: 'mine', probe: 'x' });
    expect(stable(res)).toMatchSnapshot();
    expect(Math.abs(Date.parse(res.body.data.createdAt) - thaiNow().getTime())).toBeLessThan(5000);
  });

  it.each(['000', '001', '010', '011', '100', '101', '110', '111'])('status %s', async (status) => {
    const { internet, door, plugin } = (await post({ mcuId: 'P1', status })).body.data;
    expect({ internet, door, plugin }).toMatchSnapshot();
  });

  it.each([
    ['bad status', { mcuId: 'P1', status: 'AAA' }],
    ['no status', { mcuId: 'P1' }],
    ['empty body', {}],
    ['wrong types', { mcuId: 1, status: 'x'.repeat(11), tempValue: '4', isAlert: 'no' }],
    ['date rejected', { ...log, createdAt: '2026-01-01T00:00:00Z' }],
    ['only mcuId and status', { mcuId: 'P1', status: '110' }],
  ])('%s', async (_name, body) => {
    expect(stable(await post(body))).toMatchSnapshot();
  });

  it('accepts a urlencoded body', async () => {
    const res = await call('POST', '/templog', {
      token: deviceToken('SN-A'),
      raw: 'mcuId=P1&status=110',
      type: 'application/x-www-form-urlencoded',
    });
    expect(stable(res)).toMatchSnapshot();
  });

  it('rejects a device that is not registered', async () => {
    expect(await post(log, 'GHOST')).toMatchSnapshot();
  });

  it('limits a device to 50 requests per window and tells Slack once', async () => {
    slackMessages.length = 0;
    const results = [];
    for (let i = 0; i < 53; i++) results.push(await post(log, 'SN-B'));
    // หน้าต่าง 5 นาทีอาจเปลี่ยนกลางรอบ จึงตรวจเฉพาะรอบที่โดนจำกัด
    const limited = results.filter((r) => r.status === 429);
    expect(limited.length).toBeGreaterThan(0);
    expect(limited[0]).toMatchSnapshot();
    await until(async () => slackMessages.length > 0);
    expect(slackMessages).toEqual([slackMessages[0]]);
    expect(JSON.parse(slackMessages[0])).toMatchSnapshot();
  });

  it('does not limit TMS devices', async () => {
    for (let i = 0; i < 53; i++) expect((await post(log, 'TMS-1')).status).toBe(201);
  });
});

describe('alerts', () => {
  it('stores the alert and publishes fcm-push', async () => {
    const { connection, channel } = await broker();
    await channel.assertQueue('fcm_notification_queue', { durable: true });
    await channel.purgeQueue('fcm_notification_queue');
    const res = await post({ ...log, message: ' Too hot ' }, 'SN-A', '/templog/alert/notification');
    expect(stable(res)).toMatchSnapshot();
    await post({ mcuId: 'P2', status: '110' }, 'SN-B', '/templog/alert/notification');
    const messages: unknown[] = [];
    await until(async () => {
      const m = await channel.get('fcm_notification_queue', { noAck: true });
      if (m) messages.push(stable(JSON.parse(m.content.toString())));
      return messages.length === 2;
    });
    expect(messages).toEqual(expect.any(Array));
    expect(
      messages.sort((a: any, b: any) => a.data.serial.localeCompare(b.data.serial)),
    ).toMatchSnapshot();
    await connection.close();
  });
});

describe('reading and editing', () => {
  beforeEach(async () => {
    await insertLog(db, { id: 'l1', sn: 'SN-A', at: thaiNow(-60_000), door: true });
    await insertLog(db, { id: 'l2', sn: 'SN-A', at: thaiNow(-50_000), alert: true, plug: true });
    await insertLog(db, { id: 'l3', sn: 'SN-B', at: thaiNow(-48 * 3600_000), alert: true });
    await insertLog(db, {
      id: 'l4',
      sn: 'SN-B',
      at: new Date('2026-03-05T10:00:00Z'),
      alert: true,
    });
  });

  it.each([
    '/templog/alert/notification?page=2&perpage=1',
    '/templog/history/notification',
    '/templog/history/notification?filter=2026-03-05',
    '/templog/history/notification?filter=2026-03-06',
    '/templog/history/notification?filter=2026-02-30',
    '/templog/history/notification?filter=nope',
    '/templog/dashboard/count',
    '/templog/dashboard/count?ward=W2',
    '/templog/SN-A',
    '/templog/missing',
  ])('%s', async (path) => {
    expect(stable(await call('GET', path))).toMatchSnapshot();
  });

  it.each([
    ['fields', 'l1', { message: 'edited', tempValue: 1, mcuId: ' SN-B ', door: false }],
    ['missing log', 'missing', { message: 'x' }],
    ['unknown device', 'l1', { mcuId: 'GHOST' }],
    ['null temp', 'l1', { tempValue: null }],
    ['null message', 'l1', { message: null, probe: null }],
    ['createdAt', 'l1', { createdAt: '2026-01-01T00:00:00Z' }],
    ['numeric mcuId', 'l1', { mcuId: 1 }],
    ['new id', 'l1', { id: 'l1-renamed' }],
    ['status is not a column', 'l1', { status: '110' }],
    ['wrong type', 'l1', { tempValue: 'x' }],
  ])('update: %s', async (_name, id, body) => {
    expect(stable(await call('PUT', `/templog/${id}`, { body }))).toMatchSnapshot();
  });

  it('deletes', async () => {
    expect(stable(await call('DELETE', '/templog/l1'))).toMatchSnapshot();
    expect(await call('DELETE', '/templog/l1')).toMatchSnapshot();
  });
});
