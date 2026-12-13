import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { DeviceService } from './device.service';
import { LOG_ROW_LIMIT } from '../common/utils';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { AppConfig } from '../config/configuration';
import { CreateDeviceDto } from './dto/create-device.dto';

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

describe('DeviceService.create', () => {
  // แถวที่สร้างล่าสุดไม่จำเป็นต้องมี seq มากที่สุด (ข้อมูลที่ sync มามีเวลาไทยปน UTC)
  // ถ้าใช้ createdAt จะได้ seq ซ้ำแล้วสร้างอุปกรณ์ไม่ได้ (409)
  it('กำหนด seq ต่อจากค่าที่มากที่สุด', async () => {
    const findMany = jest.fn().mockResolvedValue([{ seq: 7 }]);
    const create = jest.fn().mockResolvedValue({});
    const prisma = {
      devices: { findUnique: jest.fn().mockResolvedValue(null), findMany, create },
    } as unknown as PrismaService;
    const service = new DeviceService(
      prisma,
      { delByPattern: jest.fn() } as unknown as RedisService,
      { sign: jest.fn().mockReturnValue('token') } as unknown as JwtService,
      { get: jest.fn() } as unknown as ConfigService<AppConfig>,
    );

    await service.create({ sn: 'SN-NEW' } as CreateDeviceDto);

    expect(findMany).toHaveBeenCalledWith({ take: 1, orderBy: { seq: 'desc' } });
    expect(create.mock.calls[0][0].data.seq).toBe(8);
  });
});

describe('DeviceService กับ device token', () => {
  const row = { sn: 'SN-1', name: 'n', token: 'secret' };

  function makeTokenService() {
    const devices = {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([{ seq: 1 }]),
      create: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue(row),
      count: jest.fn().mockResolvedValue(1),
    };
    const service = new DeviceService(
      { devices } as unknown as PrismaService,
      { delByPattern: jest.fn() } as unknown as RedisService,
      { sign: jest.fn().mockReturnValue('secret') } as unknown as JwtService,
      { get: jest.fn() } as unknown as ConfigService<AppConfig>,
    );
    return { service, devices };
  }

  it('ไม่คืน token จาก create และ update', async () => {
    const { service } = makeTokenService();

    expect(await service.create({ sn: 'SN-1' } as CreateDeviceDto)).not.toHaveProperty('token');
    expect(await service.update('SN-1', {})).not.toHaveProperty('token');
  });

  it('ไม่ select token ในรายการอุปกรณ์', async () => {
    const { service, findMany } = makeService(['SN-1']);
    await service.findAll('', '', '1', '10', SUPER);

    expect(findMany.mock.calls[0][0].select).not.toHaveProperty('token');
  });
});

describe('DeviceService.findOne', () => {
  it('ไม่ select token และจำกัดจำนวน log', async () => {
    const findUnique = jest.fn().mockResolvedValue({ sn: 'SN-1' });
    const findLogs = jest.fn().mockResolvedValue([{ id: 'log-1' }]);
    const service = new DeviceService(
      {
        devices: { findFirst: jest.fn().mockResolvedValue({ sn: 'SN-1' }), findUnique },
        tempLogs: { findMany: findLogs },
      } as unknown as PrismaService,
      { get: jest.fn().mockResolvedValue(null), set: jest.fn() } as unknown as RedisService,
      {} as JwtService,
      {} as ConfigService<AppConfig>,
    );

    const result = await service.findOne('SN-1', SUPER);

    expect(findUnique.mock.calls[0][0].select).not.toHaveProperty('token');
    expect(findUnique.mock.calls[0][0].select).not.toHaveProperty('log');
    expect(findLogs).toHaveBeenCalledWith(expect.objectContaining({ take: LOG_ROW_LIMIT }));
    expect(result).toEqual({ sn: 'SN-1', log: [{ id: 'log-1' }] });
  });
});
