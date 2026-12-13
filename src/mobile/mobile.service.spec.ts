import { MobileService, WARD_ALERT_LIMIT } from './mobile.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const SUPER = { id: 'u', name: 'u', role: 'SUPER', departmentIds: [] };

describe('MobileService.findDeviceByWard', () => {
  it('จำกัด alert ต่อเครื่อง และคงรูปแบบ response เดิม', async () => {
    const findDevices = jest.fn().mockResolvedValue([{ sn: 'SN-1' }]);
    const findLogs = jest.fn().mockResolvedValue([{ id: 'alert-1' }]);
    const service = new MobileService(
      {
        devices: { findMany: findDevices },
        tempLogs: { findMany: findLogs },
      } as unknown as PrismaService,
      {
        getOrSet: (_key: string, _ttl: number, load: () => Promise<unknown>) => load(),
      } as unknown as RedisService,
    );

    const result = await service.findDeviceByWard('WID-1', SUPER);

    expect(findDevices.mock.calls[0][0].select).not.toHaveProperty('log');
    expect(findLogs).toHaveBeenCalledWith({
      where: { mcuId: 'SN-1', isAlert: true },
      orderBy: { createdAt: 'desc' },
      take: WARD_ALERT_LIMIT,
    });
    expect(result).toEqual([{ sn: 'SN-1', log: [{ id: 'alert-1' }] }]);
  });
});
