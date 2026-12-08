import { Client, types } from 'pg';

// OID ของ date และ timestamp (without time zone)
const RAW_OIDS = new Set([1082, 1114]);

/**
 * คืนค่าเวลาเป็น string ตามที่ DB ส่งมา — "createdAt" เป็นเวลาไทยที่เก็บแบบไม่มีโซน
 * ถ้าปล่อยให้ pg แปลงเป็น Date ค่าจะเลื่อนตาม TZ ของเครื่องที่รัน
 */
const rawTimestamps = {
  getTypeParser: ((oid: number, format?: any) =>
    RAW_OIDS.has(oid)
      ? (value: string) => value
      : types.getTypeParser(oid, format)) as typeof types.getTypeParser,
};

export async function connect(connectionString: string, readOnly: boolean): Promise<Client> {
  const client = new Client({
    connectionString,
    types: rawTimestamps,
    application_name: 'legacy-sync',
    keepAlive: true,
  });
  await client.connect();
  // ค่าพวกนี้มีผลกับ md5 ของแถว สองฝั่งต้องเหมือนกัน
  await client.query(`SET datestyle = 'ISO, YMD'`);
  await client.query(`SET extra_float_digits = 1`);
  if (readOnly) await client.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
  return client;
}

export async function transaction<T>(client: Client, work: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    const result = await work();
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
}

/** JSON สำหรับ json_populate_recordset: NaN/Infinity ต้องส่งเป็น string ไม่งั้นกลายเป็น null */
export function toJson(rows: object[]): string {
  return JSON.stringify(rows, (_key, value) =>
    typeof value === 'number' && !Number.isFinite(value) ? String(value) : value,
  );
}

/** กันตั้งค่าสลับกันจนเขียนทับ DB ต้นทาง */
export function assertDifferentDatabases(source: string, target: string): void {
  const identify = (url: string) => {
    const u = new URL(url);
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  };
  if (identify(source) === identify(target)) {
    throw new Error('SOURCE_DATABASE_URL and DATABASE_URL point to the same database');
  }
}
