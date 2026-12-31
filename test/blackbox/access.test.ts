import { Client } from 'pg';
import {
  BASE,
  call,
  database,
  deviceToken,
  insertLog,
  reset,
  stable,
  thaiNow,
  userToken,
} from './helpers';

let db: Client;
beforeAll(async () => {
  db = await database();
  await reset(db);
  await insertLog(db, { id: 'a1', sn: 'SN-A', at: thaiNow(-3000), alert: true, message: 'A' });
  await insertLog(db, { id: 'c1', sn: 'SN-C', at: thaiNow(-2000), alert: true, message: 'C' });
});
afterAll(() => db.end());

const scopes: [string, Parameters<typeof userToken>[0]][] = [
  ['super', { role: 'SUPER' }],
  ['service', { role: 'SERVICE' }],
  ['admin of H1', { role: 'ADMIN', tenantId: 'H1' }],
  ['legacy admin of H2', { role: 'LEGACY_ADMIN', tenantId: 'H2' }],
  ['admin without tenant', { role: 'ADMIN', departmentIds: ['W1'] }],
  ['user of W1 and W3', { role: 'LEGACY_USER', tenantId: 'H1', departmentIds: ['W3', 'W1'] }],
  ['user without ward', { role: 'LEGACY_USER', tenantId: 'H1' }],
  ['unknown role', { role: 'WHATEVER', tenantId: 'H1', departmentIds: ['W2'] }],
];

describe.each(scopes)('scope: %s', (_name, who) => {
  it.each([
    '/device',
    '/device/devices/list',
    '/templog/alert/notification',
    '/templog/history/notification',
    '/templog/dashboard/count',
    '/mobile',
    '/mobile/notifications',
    '/mobile/W1',
    '/device/SN-C',
    '/templog/SN-C',
  ])('%s', async (path) => {
    expect(stable(await call('GET', path, { who }))).toMatchSnapshot();
  });
});

describe('authentication', () => {
  const cases: [string, string | null][] = [
    ['no token', null],
    ['garbage', 'abc'],
    ['device token on a user route', deviceToken('SN-A')],
    ['refresh token', userToken({ typ: 'refresh' })],
    ['no products claim', userToken({ products: undefined })],
    ['product not enabled', userToken({ products: ['smtrack'] })],
  ];
  it.each(cases)('%s', async (_name, token) => {
    expect(await call('GET', '/device', { token })).toMatchSnapshot();
  });

  it('user token on a device route', async () => {
    expect(await call('POST', '/templog', { body: {} })).toMatchSnapshot();
  });

  it.each([
    ['POST', '/device'],
    ['GET', '/device/SN-A/token'],
    ['PUT', '/device/SN-A'],
    ['DELETE', '/device/SN-A'],
    ['PUT', '/templog/a1'],
    ['DELETE', '/templog/a1'],
    ['GET', '/backup/months'],
    ['POST', '/backup/exports/2026-01'],
    ['POST', '/backup/restores/2026-01'],
    ['DELETE', '/backup/restores/2026-01'],
  ])('%s %s needs SUPER or SERVICE', async (method, path) => {
    const who = { role: 'ADMIN', tenantId: 'H1' };
    expect(await call(method, path, { who })).toMatchSnapshot();
  });

  it('unknown route', async () => {
    expect(await call('GET', '/nope')).toMatchSnapshot();
  });

  it('health has no envelope and needs no token', async () => {
    expect(await call('GET', '/health', { token: null })).toMatchSnapshot();
  });

  it('CORS preflight', async () => {
    const res = await fetch(`${BASE}/device`, {
      method: 'OPTIONS',
      headers: { origin: 'http://x.test', 'access-control-request-method': 'PUT' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://x.test');
    expect(res.headers.get('access-control-allow-methods')).toContain('PUT');
  });
});

describe('large and untidy requests', () => {
  // token ของผู้ใช้ที่สังกัดหลายวอร์ดยาวได้หลาย KB
  it('accepts a token of a user with 250 wards', async () => {
    const departmentIds = Array.from(
      { length: 250 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const who = { role: 'LEGACY_USER', departmentIds: [...departmentIds, 'W1'] };
    expect(userToken(who).length).toBeGreaterThan(8000);
    expect((await call('GET', '/device/SN-A', { who })).status).toBe(200);
  });

  it.each([
    ['a bare percent sign', 'mcuId=P1&status=110&message=50% hot'],
    ['a semicolon', 'mcuId=P1&status=110&message=a;b'],
    ['a broken escape', 'mcuId=P1&status=110&message=%zz%4'],
    ['plus and escapes', 'mcuId=P1&status=110&message=a+b%20%E0%B8%81'],
    ['empty pairs', '&mcuId=P1&&status=110&message&'],
  ])('form body with %s', async (_name, raw) => {
    const res = await call('POST', '/templog', {
      token: deviceToken('SN-A'),
      raw,
      type: 'application/x-www-form-urlencoded',
    });
    expect([res.status, res.body.data?.message]).toMatchSnapshot();
  });
});
