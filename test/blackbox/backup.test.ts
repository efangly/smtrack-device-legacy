import { CreateBucketCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { Client } from 'pg';
import { call, database, insertLog, reset, stable } from './helpers';

let db: Client;
const s3 = new S3Client({
  region: 'us-east-1',
  endpoint: process.env.ARCHIVE_S3_ENDPOINT,
  forcePathStyle: true,
  credentials: { accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
});
const Bucket = process.env.ARCHIVE_S3_BUCKET!;

beforeAll(async () => {
  db = await database();
  await s3.send(new CreateBucketCommand({ Bucket })).catch(() => undefined);
  await reset(db);
  for (let i = 0; i < 3; i++) {
    await insertLog(db, {
      id: `k${i}`,
      sn: 'SN-A',
      at: new Date(Date.UTC(2025, 0, 1 + i, 23, 59, 59)),
      message: i === 0 ? 'line one\nline "two", ไทย' : undefined,
      temp: 1.5 * i,
    });
  }
});
afterAll(async () => {
  s3.destroy();
  await db.end();
});

const object = async (key: string) =>
  Buffer.from(
    await (await s3.send(new GetObjectCommand({ Bucket, Key: key }))).Body!.transformToByteArray(),
  );
const count = async (table: string) =>
  Number((await db.query(`SELECT count(*) FROM "${table}"`)).rows[0].count);

it('exports, restores and removes a month', async () => {
  const key = 'temp-logs/2025/01/temp-logs-2025-01';
  const exported = await call('POST', '/backup/exports/2025-01');
  expect(exported.body.data).toMatchObject({ month: '2025-01', rowCount: 3 });
  expect({ ...(stable(exported) as object) }).toMatchSnapshot({
    body: { data: { sha256: expect.any(String) } },
  });

  const csv = gunzipSync(await object(`${key}.csv.gz`));
  expect(csv.toString()).toMatchSnapshot();
  const meta = JSON.parse((await object(`${key}.meta.json`)).toString());
  expect(meta.sha256).toBe(createHash('sha256').update(csv).digest('hex'));
  expect(meta.sha256).toBe(exported.body.data.sha256);
  expect(Object.keys(meta)).toEqual(['month', 'rowCount', 'sha256', 'exportedAt', 'columns']);
  expect(meta.columns).toMatchSnapshot();

  // ยังมีแถวในตาราง restore ไม่ได้
  expect(await call('POST', '/backup/restores/2025-01')).toMatchSnapshot();
  // ตารางเหลือน้อยกว่าที่เคย export ห้ามเขียนทับ
  await db.query(`DELETE FROM "TempLogs" WHERE id = 'k2'`);
  expect(await call('POST', '/backup/exports/2025-01')).toMatchSnapshot();
  await db.query(`DELETE FROM "TempLogs"`);

  expect(await call('POST', '/backup/restores/2025-01')).toMatchSnapshot();
  expect(await count('TempLogArchive')).toBe(3);
  expect(await call('POST', '/backup/restores/2025-01')).toMatchSnapshot();

  const months = await call('GET', '/backup/months');
  expect(months.body.data).toContainEqual({
    month: '2025-01',
    sizeBytes: expect.any(Number),
    restored: true,
  });

  expect(await call('DELETE', '/backup/restores/2025-01')).toMatchSnapshot();
  expect(await count('TempLogArchive')).toBe(0);
  expect(await call('DELETE', '/backup/restores/2025-01')).toMatchSnapshot();
});

it.each([
  ['POST', 'exports'],
  ['POST', 'restores'],
  ['DELETE', 'restores'],
])('%s %s rejects a bad month', async (method, kind) => {
  expect(await call(method, `/backup/${kind}/2025-13`)).toMatchSnapshot();
});

it('restore of a month without a file', async () => {
  expect(await call('POST', '/backup/restores/2001-01')).toMatchSnapshot();
});
