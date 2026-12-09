import { createHash } from 'node:crypto';

/** "createdAt" ของระบบนี้คือเวลาไทยแบบไม่มีโซน ส่วนเวลาใน ObjectId เป็น UTC จริง */
export const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

// namespace คงที่ของ UUIDv5 — ห้ามเปลี่ยน ไม่งั้นรันซ้ำแล้วได้แถวซ้ำ
const NAMESPACE = Buffer.from('6f1d3c0a8b5e4c2f9a7d1e4b2c8f0a35', 'hex');

export function uuidV5(name: string): string {
  const hash = createHash('sha1').update(NAMESPACE).update(name).digest().subarray(0, 16);
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

export interface MongoTempLog {
  _id: { toHexString(): string; getTimestamp(): Date };
  [field: string]: unknown;
}

const text = (v: unknown) => (typeof v === 'string' ? v.split('\u0000').join('') : null);
const flag = (v: unknown) => v === true;
const num = (v: unknown) => (typeof v === 'number' ? v : 0);

/**
 * Mongo ไม่เก็บ id เดิม และ createdAt/updatedAt ในเอกสารเป็นเวลาที่ service เริ่มทำงาน
 * ไม่ใช่เวลาของ log — จึงใช้เวลาจาก _id (ตรงกับ Postgres ภายในไม่กี่วินาที)
 */
export function toTempLog(doc: MongoTempLog) {
  const createdAt = new Date(doc._id.getTimestamp().getTime() + BANGKOK_OFFSET_MS)
    .toISOString()
    .slice(0, -1);
  return {
    id: uuidV5(`mongo:templogs:${doc._id.toHexString()}`),
    mcuId: text(doc.mcuId) ?? '',
    internet: flag(doc.internet),
    door: flag(doc.door),
    plugin: flag(doc.plugin),
    tempValue: num(doc.tempValue),
    realValue: num(doc.realValue),
    date: text(doc.date),
    time: text(doc.time),
    isAlert: flag(doc.isAlert),
    message: text(doc.message),
    probe: text(doc.probe),
    createdAt,
    updatedAt: createdAt,
  };
}

/** ขอบเขตเวลาของ _id (UTC จริง) สำหรับวันที่แบบเวลาไทย "YYYY-MM-DD" */
export function bangkokDayStart(day: string): Date {
  const ms = Date.parse(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(ms)) {
    throw new Error(`invalid date "${day}" (YYYY-MM-DD)`);
  }
  return new Date(ms - BANGKOK_OFFSET_MS);
}
