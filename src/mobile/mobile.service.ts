import { Injectable } from '@nestjs/common';
import { JwtPayloadDto } from '../common/dto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { Prisma } from '../generated/prisma/client';

@Injectable()
export class MobileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async findNotification(device: string, user: JwtPayloadDto) {
    const { conditions, key } = this.findCondition(device, user);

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
        where: conditions,
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async findDeviceByWard(ward: string) {
    return this.redis.getOrSet(`legacy-ward:${ward}`, 10, () =>
      this.prisma.devices.findMany({
        where: { ward },
        select: {
          id: true,
          sn: true,
          name: true,
          ward: true,
          hospital: true,
          log: { where: { isAlert: true } },
        },
      }),
    );
  }

  /**
   * ระบุ device มา = ดูของเครื่องนั้นเครื่องเดียว, ไม่ระบุ = ดูตามสิทธิ์ของ role
   * (เงื่อนไขชุดเดียวกับ TemplogService.findCondition แต่คนละ cache prefix
   * เพราะ select คนละชุดกัน — ใช้ key ร่วมกันจะได้ข้อมูลผิดรูป)
   */
  private findCondition(
    device: string,
    user: JwtPayloadDto,
  ): { conditions: Prisma.TempLogsWhereInput; key: string } {
    if (device) {
      return { conditions: { isAlert: true, mcuId: device }, key: `mobile-templog:${device}` };
    }
    switch (user.role) {
      case 'LEGACY_USER':
        return {
          conditions: { isAlert: true, device: { ward: user.wardId } },
          key: `mobile-templog:${user.wardId}`,
        };
      case 'LEGACY_ADMIN':
      case 'ADMIN':
        return {
          conditions: { isAlert: true, device: { hospital: user.hosId } },
          key: `mobile-templog:${user.hosId}`,
        };
      case 'SERVICE':
        return {
          conditions: { isAlert: true, NOT: { device: { hospital: 'HID-DEVELOPMENT' } } },
          key: 'mobile-templog:HID-DEVELOPMENT',
        };
      default:
        return { conditions: { isAlert: true }, key: 'mobile-templog' };
    }
  }
}
