import { BadRequestException } from '@nestjs/common';
import { GraphService } from './graph.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const SUPER = { id: 'u', name: 'u', role: 'SUPER', departmentIds: [] };

/** ประกอบ tagged-template ที่ $queryRaw ได้รับ กลับมาเป็นสตริงเพื่อตรวจเนื้อ SQL */
function sqlOf(call: unknown[]): string {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  return strings.reduce((acc, s, i) => acc + s + (i < values.length ? `«${values[i]}»` : ''), '');
}

function makeService() {
  const queryRaw = jest.fn().mockResolvedValue([]);
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
  // getOrSet ตัวจริงจะเรียก factory เมื่อ cache miss — stub ให้เรียกทันทีเสมอ
  const redis = {
    getOrSet: jest.fn((_k: string, _t: number, factory: () => Promise<unknown>) => factory()),
  } as unknown as RedisService;
  return { service: new GraphService(prisma, redis), queryRaw, redis };
}

describe('GraphService.findAll', () => {
  it('filter=day คืนจุดดิบ ไม่ time_bucket', async () => {
    const { service, queryRaw } = makeService();
    await service.findAll('SN-1', 'day', SUPER);

    const sql = sqlOf(queryRaw.mock.calls[0]);
    expect(sql).not.toContain('time_bucket');
    expect(sql).toContain("INTERVAL '1 day'");
  });

  it.each([
    ['SN-1', 'week', '15 minutes'],
    ['TMS-1', 'week', '30 minutes'],
    ['SN-1', 'month', '30 minutes'],
    ['TMS-1', 'month', '1 hour'],
  ])('%s filter=%s ใช้ bucket %s', async (sn, filter, bucket) => {
    const { service, queryRaw } = makeService();
    await service.findAll(sn, filter, SUPER);

    const sql = sqlOf(queryRaw.mock.calls[0]);
    expect(sql).toContain('time_bucket');
    expect(sql).toContain(`«${bucket}»`);
  });

  it.each(['day', 'week', 'month', '2026-01-01,2026-01-31'])(
    'filter=%s แยกข้อมูลตามโพรบ',
    async (filter) => {
      const { service, queryRaw } = makeService();
      await service.findAll('SN-1', filter, SUPER);

      const sql = sqlOf(queryRaw.mock.calls[0]);
      expect(sql).toContain('"probe"');
      if (filter !== 'day') expect(sql).toContain('GROUP BY 1, 3');
    },
  );

  it('ช่วงวันที่แบบ from,to ครอบคลุมถึงสิ้นวันของ to', async () => {
    const { service, queryRaw } = makeService();
    await service.findAll('SN-1', '2026-01-01,2026-01-31', SUPER);

    const sql = sqlOf(queryRaw.mock.calls[0]);
    expect(sql).toContain('«2026-01-01T00:00:00Z»');
    expect(sql).toContain('«2026-01-31T00:00:00Z»');
    expect(sql).toContain("INTERVAL '1 day'");
  });

  /**
   * regression: เคยเขียนเป็น `AT TIME ZONE 'UTC'` (ยกมาจากโปรเจค backend) ซึ่งผิดสำหรับที่นี่
   * เพราะ "createdAt" เก็บ wall-clock ไทย ไม่ใช่ UTC จริง — หน้าต่างเวลาจึงกว้างเกินไป 7 ชั่วโมง
   */
  it.each(['day', 'week', 'month'])(
    'filter=%s เทียบ "ตอนนี้" ในโซนเดียวกับที่ข้อมูลเก็บไว้',
    async (filter) => {
      const { service, queryRaw } = makeService();
      await service.findAll('SN-1', filter, SUPER);

      const sql = sqlOf(queryRaw.mock.calls[0]);
      expect(sql).toContain('NOW() AT TIME ZONE «Asia/Bangkok»');
      expect(sql).not.toContain("AT TIME ZONE 'UTC'");
      // และห้าม shift เองแบบ Flux เดิม
      expect(sql).not.toMatch(/7 hours?/);
    },
  );

  it('sn หรือ filter ว่าง ต้อง throw', async () => {
    const { service } = makeService();
    await expect(service.findAll('', 'day', SUPER)).rejects.toThrow(BadRequestException);
    await expect(service.findAll('SN-1', '', SUPER)).rejects.toThrow(BadRequestException);
  });
});

describe('GraphService.dailyResult', () => {
  it('รวมผล freq กับ notification เข้าด้วยกันตาม sn', async () => {
    const queryRaw = jest
      .fn()
      .mockResolvedValueOnce([{ sn: 'SN-1', freq: 3n }])
      .mockResolvedValueOnce([
        { sn: 'SN-1', notification: 2n },
        { sn: 'SN-2', notification: 5n },
      ]);
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    const redis = {
      getOrSet: jest.fn((_k: string, _t: number, f: () => Promise<unknown>) => f()),
    } as unknown as RedisService;

    const result = await new GraphService(prisma, redis).dailyResult('2026-01-15', SUPER);

    expect(result).toEqual([
      { sn: 'SN-1', freq: 3, notification: 2 },
      { sn: 'SN-2', notification: 5 },
    ]);
  });

  it('ตัดอุปกรณ์ TMS ออกจากการนับ freq', async () => {
    const { service, queryRaw } = makeService();
    await service.dailyResult('2026-01-15', SUPER);

    expect(sqlOf(queryRaw.mock.calls[0])).toContain("NOT LIKE 'TMS%'");
  });
});
