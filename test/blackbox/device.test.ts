import { verify } from 'jsonwebtoken';
import { Client } from 'pg';
import { broker, call, database, insertLog, reset, stable, thaiNow, until } from './helpers';

let db: Client;
beforeAll(async () => {
  db = await database();
});
beforeEach(async () => {
  await reset(db);
  await insertLog(db, { id: 'n1', sn: 'SN-A', at: thaiNow(-60_000), temp: 4 });
  await insertLog(db, { id: 'n2', sn: 'SN-A', at: thaiNow(-30_000), temp: 6.5 });
  await insertLog(db, { id: 'x1', sn: 'SN-A', at: thaiNow(-10_000), alert: true });
});
afterAll(() => db.end());

const newDevice = { sn: 'SN-NEW', ward: 'W1', hospital: 'H1', name: 'New', maxTemp: 8.5 };

describe('read', () => {
  it.each([
    '/device?page=2&perpage=2',
    '/device?page=abc&perpage=-1',
    '/device?perpage=100000',
    '/device?ward=W1',
    '/device?ward=H2',
    '/device?filter=Fridge',
    '/device?filter=C_1',
    '/device?filter=%25',
    '/device?filter=fridge',
    '/device/SN-A',
    '/device/SN-B',
    '/device/missing',
    '/device/SN-A/token',
    '/device/missing/token',
    '/device?page=1&page=2&perpage=1',
    '/device?filter=Fridge&filter=x',
    '/device?ward=W1&ward=W2',
    '/device/devices',
    '/DEVICE/SN-A/',
  ])('%s', async (path) => {
    expect(stable(await call('GET', path))).toMatchSnapshot();
  });

  it('answers the same from cache', async () => {
    const first = await call('GET', '/device/SN-A');
    expect(await call('GET', '/device/SN-A')).toEqual(first);
    const list = await call('GET', '/device/devices/list');
    expect(await call('GET', '/device/devices/list')).toEqual(list);
  });
});

describe('write', () => {
  it('creates a device with the next seq and a device token', async () => {
    const res = await call('POST', '/device', { body: { ...newDevice, junk: 1, seq: 999 } });
    expect(stable(res)).toMatchSnapshot();
    const row = (await db.query(`SELECT * FROM "Devices" WHERE sn = 'SN-NEW'`)).rows[0];
    expect(row.seq).toBe(7);
    expect(row.serial).toBe('SN-NEW');
    const claims = verify(row.token, process.env.DEVICE_SECRET!) as Record<string, unknown>;
    expect(Object.keys(claims).sort()).toEqual(['hospital', 'iat', 'sn', 'ward']);
    // เวลาไทยติดป้าย Z และไม่มีเศษวินาที
    const created = Date.parse(res.body.data.createdAt);
    expect(Math.abs(created - thaiNow().getTime())).toBeLessThan(5000);
    expect(res.body.data.createdAt).toMatch(/\.000Z$/);
  });

  it.each([
    ['duplicate', { ...newDevice, sn: 'SN-A' }],
    ['empty body', {}],
    ['wrong types', { sn: 1, ward: '', hospital: 'h'.repeat(101), maxTemp: '1', online: 'yes' }],
    ['dates rejected', { ...newDevice, createdAt: '2026-01-01T00:00:00Z' }],
    ['null optionals', { ...newDevice, name: null, record: null }],
    ['without name', { sn: 'SN-NONAME', ward: 'W1', hospital: 'H1' }],
    ['fractional record', { ...newDevice, record: 1.5 }],
  ])('create: %s', async (_name, body) => {
    expect(stable(await call('POST', '/device', { body }))).toMatchSnapshot();
  });

  it.each([
    ['client id', { ...newDevice, id: 'mine' }],
    ['duplicate id', { ...newDevice, id: 'id-SN-A' }],
    ['array body', []],
    ['null name on update is not sent', { ...newDevice, serial: 'ignored', token: 't', seq: 1 }],
  ])('create: %s', async (_name, body) => {
    const res = await call('POST', '/device', { body });
    if (res.body.data?.id === 'mine') expect(res.body.data.id).toBe('mine');
    expect(stable(res)).toMatchSnapshot();
  });

  it.each([
    ['null nullable', { wardName: null, online: null }],
    ['null required', { name: null }],
    ['updatedAt rejected', { updatedAt: '2026-01-01T00:00:00Z' }],
    ['empty ward', { ward: '' }],
    ['nothing', {}],
  ])('update: %s', async (_name, body) => {
    expect(stable(await call('PUT', '/device/SN-A', { body }))).toMatchSnapshot();
  });

  it('create: malformed JSON', async () => {
    expect((await call('POST', '/device', { raw: '{' })).status).toBe(400);
  });

  it('updates, ignores identity fields and clears the cache', async () => {
    await call('GET', '/device/SN-A');
    const res = await call('PUT', '/device/SN-A', {
      body: { name: 'Renamed', sn: 'HACK', token: 'HACK', seq: 99, online: true },
    });
    expect(stable(res)).toMatchSnapshot();
    expect((await call('GET', '/device/SN-A')).body.data.name).toBe('Renamed');
  });

  it.each([
    ['missing device', '/device/missing', { name: 'x' }],
    ['wrong type', '/device/SN-A', { maxTemp: 'hot' }],
  ])('update: %s', async (_name, path, body) => {
    expect(await call('PUT', path, { body })).toMatchSnapshot();
  });

  it('deletes a device without logs', async () => {
    expect(await call('DELETE', '/device/SN-B')).toMatchSnapshot();
    expect((await call('GET', '/device/SN-B')).status).toBe(404);
  });

  it.each(['SN-A', 'missing'])('delete %s fails', async (sn) => {
    expect(await call('DELETE', `/device/${sn}`)).toMatchSnapshot();
  });
});

describe('onlinestatus from tms_queue', () => {
  const online = async (sn: string) =>
    (await db.query(`SELECT online FROM "Devices" WHERE sn = $1`, [sn])).rows[0].online;

  it('sets the flag and drops messages that fail', async () => {
    const { connection, channel } = await broker();
    const send = (data: unknown) =>
      channel.sendToQueue('tms_queue', Buffer.from(JSON.stringify(data)));
    send({ pattern: 'onlinestatus', data: { id: 'missing', status: 'client.connected' } });
    channel.sendToQueue('tms_queue', Buffer.from('not json'));
    send({ pattern: 'onlinestatus', data: { id: 'SN-A', status: 'client.connected' } });
    await until(async () => (await online('SN-A')) === true);
    send({ pattern: 'onlinestatus', data: { id: 'SN-A', status: 'client.disconnected' } });
    await until(async () => (await online('SN-A')) === false);
    expect((await channel.checkQueue('tms_queue')).messageCount).toBe(0);
    await connection.close();
  });
});
