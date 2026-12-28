import { NotFoundException } from '@nestjs/common';
import { MOBILE_ALERT_LIMIT, MobileService, WARD_ALERT_LIMIT } from './mobile.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { dateFormat } from '../common/utils';

const SUPER = { id: 'u', name: 'u', role: 'SUPER', departmentIds: [] };
const USER = { id: 'u', name: 'u', role: 'USER', departmentIds: ['WID-1'] };
const NOW = new Date('2026-12-28T10:00:00');
const SINCE = dateFormat(new Date('2026-12-27T10:00:00'));

const redis = {
  getOrSet: (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
} as unknown as RedisService;

const serviceWith = (prisma: object) =>
  new MobileService(prisma as unknown as PrismaService, redis);

beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
afterEach(() => jest.useRealTimers());

describe('MobileService.findNotification', () => {
  it('คืนเฉพาะ 24 ชม.ล่าสุด และจำกัดจำนวน', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = serviceWith({ tempLogs: { findMany } });

    await service.findNotification('', SUPER);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: MOBILE_ALERT_LIMIT,
        where: { isAlert: true, createdAt: { gte: SINCE } },
      }),
    );
  });
});

describe('MobileService.findAllNotification', () => {
  it('แบ่งหน้าโดยไม่จำกัดเวลา และคืนยอดรวม', async () => {
    const findMany = jest.fn().mockResolvedValue([{ mcuId: 'SN-1' }]);
    const count = jest.fn().mockResolvedValue(41);
    const service = serviceWith({ tempLogs: { findMany, count } });

    const result = await service.findAllNotification('SN-1', '3', '', SUPER);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: MOBILE_ALERT_LIMIT,
        skip: 2 * MOBILE_ALERT_LIMIT,
        where: { mcuId: 'SN-1', isAlert: true },
      }),
    );
    expect(count).toHaveBeenCalledWith({ where: { mcuId: 'SN-1', isAlert: true } });
    expect(result).toEqual({ total: 41, notifications: [{ mcuId: 'SN-1' }] });
  });

  it('เครื่องนอกสิทธิ์ตอบ 404', async () => {
    const findMany = jest.fn();
    const service = serviceWith({
      devices: { findFirst: jest.fn().mockResolvedValue(null) },
      tempLogs: { findMany },
    });

    await expect(service.findAllNotification('SN-9', '1', '20', USER)).rejects.toThrow(
      NotFoundException,
    );
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('MobileService.findDeviceByWard', () => {
  it('แนบ alert ล่าสุดไม่กี่แถว พร้อมยอด 24 ชม. ต่อเครื่อง', async () => {
    const findDevices = jest.fn().mockResolvedValue([{ sn: 'SN-1' }, { sn: 'SN-2' }]);
    const groupBy = jest.fn().mockResolvedValue([{ mcuId: 'SN-1', _count: { _all: 12 } }]);
    const findLogs = jest.fn().mockResolvedValue([]);
    const service = serviceWith({
      devices: { findMany: findDevices },
      tempLogs: { findMany: findLogs, groupBy },
    });

    const result = await service.findDeviceByWard('WID-1', SUPER);

    expect(findDevices.mock.calls[0][0].select).not.toHaveProperty('log');
    expect(findLogs).toHaveBeenCalledWith({
      where: { mcuId: 'SN-1', isAlert: true, createdAt: { gte: SINCE } },
      orderBy: { createdAt: 'desc' },
      take: WARD_ALERT_LIMIT,
    });
    expect(result).toEqual([
      { sn: 'SN-1', notificationCount: 12, log: [] },
      { sn: 'SN-2', notificationCount: 0, log: [] },
    ]);
  });
});
