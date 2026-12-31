import { connect, type Channel, type ChannelModel } from 'amqplib';
import Redis from 'ioredis';
import { sign } from 'jsonwebtoken';
import { Client } from 'pg';

export const BASE = `http://127.0.0.1:${process.env.PORT}/legacy`;

export async function database(): Promise<Client> {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
}

export async function broker(): Promise<{ connection: ChannelModel; channel: Channel }> {
  const connection = await connect(process.env.RABBITMQ_URL!);
  return { connection, channel: await connection.createChannel() };
}

export async function flushRedis(): Promise<void> {
  const redis = new Redis(process.env.REDIS_URL!);
  await redis.flushdb();
  await redis.quit();
}

/** "ตอนนี้" ตามเวลาไทยในรูปที่คอลัมน์ createdAt เก็บ */
export const thaiNow = (offsetMs = 0): Date => new Date(Date.now() + 7 * 3600_000 + offsetMs);
/** ค่าสำหรับ INSERT ลง timestamp without time zone */
export const sqlTime = (d: Date): string => d.toISOString().slice(0, -1);

export interface Who {
  role?: string;
  tenantId?: string;
  departmentIds?: string[];
  products?: unknown;
  typ?: string;
}

export function userToken(who: Who = {}): string {
  const claims = {
    typ: 'access',
    id: 'u1',
    name: 'tester',
    role: 'SUPER',
    departmentIds: [],
    products: ['legacy'],
    ...who,
  };
  return sign(claims, process.env.JWT_SECRET!, { expiresIn: '1h' });
}

export const deviceToken = (sn: string, hospital = 'H1', ward = 'W1'): string =>
  sign({ sn, hospital, ward }, process.env.DEVICE_SECRET!);

export interface Reply {
  status: number;
  body: any;
}

export async function call(
  method: string,
  path: string,
  opts: { token?: string | null; who?: Who; body?: unknown; raw?: string; type?: string } = {},
): Promise<Reply> {
  const headers: Record<string, string> = {};
  const token = opts.token === undefined ? userToken(opts.who) : opts.token;
  if (token) headers.authorization = `Bearer ${token}`;
  let body = opts.raw;
  if (opts.body !== undefined) body = JSON.stringify(opts.body);
  if (body !== undefined) headers['content-type'] = opts.type ?? 'application/json';
  const res = await fetch(`${BASE}${path}`, { method, headers, body });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) };
  } catch {
    return { status: res.status, body: text };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** แทนค่าที่เปลี่ยนทุกรอบด้วยชื่อชนิด — รูปแบบต้องตรงจึงถูกแทน ผิดรูปแบบจะโผล่ใน golden */
export function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stable(v)]));
  }
  if (typeof value !== 'string') return value;
  if (UUID.test(value)) return '<uuid>';
  if (ISO.test(value)) return '<time>';
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) return '<jwt>';
  return value;
}

export interface SeedLog {
  id: string;
  sn: string;
  at: Date;
  temp?: number;
  alert?: boolean;
  door?: boolean;
  plug?: boolean;
  probe?: string;
  message?: string;
}

export async function insertLog(db: Client, log: SeedLog): Promise<void> {
  await db.query(
    `INSERT INTO "TempLogs" (id, "mcuId", internet, door, plugin, "tempValue", "realValue",
       date, "time", "isAlert", message, probe, "createdAt", "updatedAt")
     VALUES ($1,$2,true,$3,$4,$5,$5,'2026-01-01','00:00:00',$6,$7,$8,$9,$9)`,
    [
      log.id,
      log.sn,
      log.door ?? false,
      log.plug ?? false,
      log.temp ?? 5,
      log.alert ?? false,
      log.message ?? null,
      log.probe ?? '1',
      sqlTime(log.at),
    ],
  );
}

export const DEVICES: [string, string, string, string, number][] = [
  ['SN-A', 'H1', 'W1', 'Fridge A', 1],
  ['SN-B', 'H1', 'W2', 'Fridge B', 2],
  ['SN-C', 'H2', 'W3', 'Fridge C_1', 3],
  ['TMS-1', 'H1', 'W1', 'TMS one', 4],
  ['SN-DEV', 'HID-DEVELOPMENT', 'W9', 'Dev fridge', 5],
  ['SN-ZERO', '0', '0', 'Unassigned', 6],
];

/** ล้างทุกตารางแล้วใส่ชุดอุปกรณ์มาตรฐาน */
export async function reset(db: Client): Promise<void> {
  await db.query(`SELECT remove_retention_policy('"TempLogs"', if_exists => true)`);
  await db.query(
    'TRUNCATE "TempLogs", "TempLogArchive", "Devices", archive_export, archive_restore',
  );
  for (const [sn, hospital, ward, name, seq] of DEVICES) {
    await db.query(
      `INSERT INTO "Devices" (id, sn, seq, name, ward, "wardName", hospital, "hospitalName",
         token, serial, "maxTemp", "minTemp", "createdAt", "updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$2,8,2,'2026-01-01','2026-01-01')`,
      [
        `id-${sn}`,
        sn,
        seq,
        name,
        ward,
        `Ward ${ward}`,
        hospital,
        `Hospital ${hospital}`,
        `token-${sn}`,
      ],
    );
  }
  await flushRedis();
}

export async function until<T>(probe: () => Promise<T | null | undefined | false>): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = await probe();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('condition not met in 5s');
}
