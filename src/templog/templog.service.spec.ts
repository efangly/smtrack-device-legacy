import { BadRequestException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TemplogService } from './templog.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { DevicePayloadDto } from '../common/dto';
import { AppConfig } from '../config/configuration';
import { CreateTemplogDto } from './dto/create-templog.dto';
import { AlertPushService } from '../push/alert-push.service';

/**
 * ตารางความจริงที่ยกมาจาก switch 8 เคสของโค้ดเดิมแบบคำต่อคำ
 * เป็นหลักฐานว่าการ refactor เป็น bit parsing 3 บรรทัดให้ผลเหมือนเดิมทุกเคส
 */
const LEGACY_STATUS_TABLE: Record<string, { internet: boolean; door: boolean; plugin: boolean }> = {
  '000': { internet: false, door: true, plugin: true },
  '001': { internet: false, door: true, plugin: false },
  '010': { internet: false, door: false, plugin: true },
  '011': { internet: false, door: false, plugin: false },
  '100': { internet: true, door: true, plugin: true },
  '101': { internet: true, door: true, plugin: false },
  '110': { internet: true, door: false, plugin: true },
  '111': { internet: true, door: false, plugin: false },
};

const device: DevicePayloadDto = { id: 'SN-001', hosId: 'HID-1', wardId: 'WID-1' };

function makeService(overrides: {
  create?: jest.Mock;
  canRequest?: jest.Mock;
  slackWebhook?: string;
}) {
  const prisma = {
    tempLogs: { create: overrides.create ?? jest.fn().mockResolvedValue({ id: 'log-1' }) },
  } as unknown as PrismaService;

  const redis = {
    canRequest: overrides.canRequest ?? jest.fn().mockResolvedValue(1),
    delByPattern: jest.fn().mockResolvedValue(undefined),
  } as unknown as RedisService;

  const config = {
    get: jest.fn().mockReturnValue(overrides.slackWebhook),
  } as unknown as ConfigService<AppConfig>;

  const notify = jest.fn().mockReturnValue(new Promise(() => undefined));
  const push = { notify } as unknown as AlertPushService;

  return { service: new TemplogService(prisma, redis, config, push), prisma, redis, notify };
}

function dto(status: string): CreateTemplogDto {
  return { mcuId: 'probe-1', status, tempValue: 5, realValue: 5 } as CreateTemplogDto;
}

describe('TemplogService.create — การแปลง status', () => {
  it.each(Object.entries(LEGACY_STATUS_TABLE))(
    'status ลงท้าย %s ให้ผลเหมือน switch เดิม',
    async (bits, expected) => {
      const create = jest.fn().mockResolvedValue({ id: 'log-1' });
      const { service } = makeService({ create });

      // prefix 5 ตัวหน้าถูกตัดทิ้งเสมอ (ของเดิมใช้ substring(5))
      await service.create(dto(`ABCDE${bits}`), device);

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining(expected) }),
      );
    },
  );

  it('เขียนลง DB ตรง ๆ ไม่ได้ผ่านคิว และคืนแถวที่ commit แล้ว', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'log-42', mcuId: 'SN-001' });
    const { service, redis } = makeService({ create });

    const result = await service.create(dto('XXXXX100'), device);

    expect(result).toEqual({ id: 'log-42', mcuId: 'SN-001' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(redis.delByPattern).toHaveBeenCalledWith('templog*');
  });

  it('mcuId ที่อุปกรณ์ส่งมาถูกเก็บเป็น probe ส่วน mcuId จริงมาจาก JWT', async () => {
    const create = jest.fn().mockResolvedValue({});
    const { service } = makeService({ create });

    await service.create(dto('XXXXX111'), device);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ mcuId: 'SN-001', probe: 'probe-1' }),
      }),
    );
  });

  it.each(['', 'XXXXXabc', 'XXXXX12', 'XXXXX222'])(
    'status ที่ parse ไม่ได้ (%s) ต้อง throw ไม่ใช่บันทึกว่าทุกอย่างปกติ',
    async (status) => {
      const create = jest.fn();
      const { service } = makeService({ create });

      await expect(service.create(dto(status), device)).rejects.toThrow(BadRequestException);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('status ที่หายไปทั้งฟิลด์ก็ต้อง throw', async () => {
    const create = jest.fn();
    const { service } = makeService({ create });

    await expect(service.create({ mcuId: 'p' } as CreateTemplogDto, device)).rejects.toThrow(
      BadRequestException,
    );
    expect(create).not.toHaveBeenCalled();
  });
});

describe('TemplogService.create — push', () => {
  it('ส่ง push เฉพาะแถว alert และไม่รอ broker', async () => {
    const row = { id: 'log-1', isAlert: true };
    const create = jest.fn().mockResolvedValue(row);
    const { service, notify } = makeService({ create });

    // notify ไม่เคย resolve: ถ้า create รอ เทสจะ timeout
    await expect(service.create(dto('XXXXX100'), device)).resolves.toBe(row);
    expect(notify).toHaveBeenCalledWith(row);
  });

  it('log ปกติไม่ push', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'log-1', isAlert: false });
    const { service, notify } = makeService({ create });

    await service.create(dto('XXXXX100'), device);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('TemplogService.create — rate limit', () => {
  it('เกิน 50 ครั้งใน 5 นาที ต้องตอบ 429 และไม่เขียน DB', async () => {
    const create = jest.fn();
    const { service } = makeService({ create, canRequest: jest.fn().mockResolvedValue(51) });

    await expect(service.create(dto('XXXXX000'), device)).rejects.toThrow(HttpException);
    expect(create).not.toHaveBeenCalled();
  });

  it('ที่ 50 พอดียังผ่านได้', async () => {
    const create = jest.fn().mockResolvedValue({});
    const { service } = makeService({ create, canRequest: jest.fn().mockResolvedValue(50) });

    await service.create(dto('XXXXX000'), device);
    expect(create).toHaveBeenCalled();
  });

  it('อุปกรณ์ตระกูล TMS ได้รับการยกเว้น แม้จะเกิน limit', async () => {
    const create = jest.fn().mockResolvedValue({});
    const { service } = makeService({ create, canRequest: jest.fn().mockResolvedValue(9999) });

    await service.create(dto('XXXXX000'), { ...device, id: 'TMS-001' });
    expect(create).toHaveBeenCalled();
  });
});

describe('TemplogService — เพดานจำนวนแถว', () => {
  const SUPER = { id: 'u', name: 'u', role: 'SUPER', departmentIds: [] };

  function makeReader() {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { tempLogs: { findMany } } as unknown as PrismaService;
    const redis = {
      getOrSet: jest.fn((_k: string, _t: number, factory: () => Promise<unknown>) => factory()),
    } as unknown as RedisService;
    const service = new TemplogService(
      prisma,
      redis,
      {} as ConfigService<AppConfig>,
      {} as AlertPushService,
    );
    return { service, findMany };
  }

  it('log ของเครื่องเดียวและประวัติ alert จำกัดที่ 1,000 แถว', async () => {
    const { service, findMany } = makeReader();
    await service.findOne('SN-1', SUPER);
    await service.findHistory(SUPER);

    expect(findMany.mock.calls.map(([args]) => args.take)).toEqual([1000, 1000]);
  });

  it('perpage ไม่เกิน 100', async () => {
    const { service, findMany } = makeReader();
    await service.findAll('-3', '999999', SUPER);

    expect(findMany.mock.calls[0][0]).toMatchObject({ take: 100, skip: 0 });
  });

  it('วันที่ที่ไม่มีจริงตอบ 400', async () => {
    const { service } = makeReader();
    await expect(service.findHistory(SUPER, '2026-13-45')).rejects.toThrow(BadRequestException);
  });
});
