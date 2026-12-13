import { Injectable } from '@nestjs/common';
import { JwtPayloadDto } from '../common/dto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { assertDeviceVisible, deviceScope, templogScope } from '../common/scope';

/** เพดาน alert ต่อเครื่อง เท่ากับ `findNotification` */
export const WARD_ALERT_LIMIT = 99;

@Injectable()
export class MobileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /** ระบุ device มา = ของเครื่องนั้นเครื่องเดียว, ไม่ระบุ = ทุกเครื่องที่ผู้ใช้เห็นได้ */
  async findNotification(device: string, user: JwtPayloadDto) {
    if (device) await assertDeviceVisible(this.prisma, device, user);
    const scope = templogScope(user);
    // คนละ cache prefix กับ TemplogService เพราะ select คนละชุด
    const key = device ? `mobile-templog:sn:${device}` : `mobile-templog:${scope.key}`;

    return this.redis.getOrSet(key, 30, () =>
      this.prisma.tempLogs.findMany({
        take: 99,
        select: {
          mcuId: true,
          message: true,
          probe: true,
          device: { select: { name: true, wardName: true, hospitalName: true } },
          createdAt: true,
        },
        where: device ? { isAlert: true, mcuId: device } : { ...scope.where, isAlert: true },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async findDeviceByWard(ward: string, user: JwtPayloadDto) {
    const scope = deviceScope(user);
    return this.redis.getOrSet(`legacy-ward:${scope.key}:${ward}`, 10, async () => {
      const devices = await this.prisma.devices.findMany({
        where: { AND: [{ ward }, scope.where ?? {}] },
        select: { id: true, sn: true, name: true, ward: true, hospital: true },
      });
      // ถามทีละเครื่อง: `take` ใน relation ไม่กลายเป็น LIMIT (ดู DeviceService.withLatestLog)
      return Promise.all(
        devices.map(async (device) => ({
          ...device,
          log: await this.prisma.tempLogs.findMany({
            where: { mcuId: device.sn, isAlert: true },
            orderBy: { createdAt: 'desc' },
            take: WARD_ALERT_LIMIT,
          }),
        })),
      );
    });
  }
}
