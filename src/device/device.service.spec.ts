import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { DeviceService } from './device.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AppConfig } from '../config/configuration';

const SUPER = { id: 'u', name: 'u', role: 'SUPER', departmentIds: [] };

function makeService(sns: string[]) {
  const findMany = jest.fn().mockResolvedValue(sns.map((sn) => ({ sn })));
  const count = jest.fn().mockResolvedValue(sns.length);
  // SN-EMPTY = อุปกรณ์ที่ยังไม่เคยส่ง log
  const findFirst = jest.fn(({ where }: { where: { mcuId: string } }) =>
    Promise.resolve(where.mcuId === 'SN-EMPTY' ? null : { mcuId: where.mcuId, tempValue: 5 }),
  );
  const prisma = {
    devices: { findMany, count },
    tempLogs: { findFirst },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  } as unknown as PrismaService;
  const redis = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn(),
  } as unknown as RedisService;
  const service = new DeviceService(
    prisma,
    redis,
    {} as JwtService,
    {} as ConfigService<AppConfig>,
  );
  return { service, findMany, findFirst };
}

describe('DeviceService.findAll', () => {
  // Prisma ไม่ใส่ LIMIT ให้ relation ที่ `take` ใน select: จะโหลด log ทั้งหมดของทุกเครื่อง
  // มาตัดในหน่วยความจำ จึงห้ามดึง log ผ่าน select
  it('ไม่ดึง log ผ่าน relation ของอุปกรณ์', async () => {
    const { service, findMany } = makeService(['SN-1']);
    await service.findAll('', '', '1', '10', SUPER);

    expect(findMany.mock.calls[0][0].select).not.toHaveProperty('log');
  });

  it('ดึง log ปกติล่าสุดหนึ่งแถวต่อเครื่อง โดยคงรูปแบบ response เดิม', async () => {
    const { service, findFirst } = makeService(['SN-1', 'SN-EMPTY']);
    const result = await service.findAll('', '', '1', '10', SUPER);

    expect(findFirst).toHaveBeenCalledWith({
      where: { mcuId: 'SN-1', isAlert: false },
      orderBy: { createdAt: 'desc' },
    });
    expect(result).toEqual({
      total: 2,
      devices: [
        { sn: 'SN-1', log: [{ mcuId: 'SN-1', tempValue: 5 }] },
        { sn: 'SN-EMPTY', log: [] },
      ],
    });
  });
});
