import { Injectable } from '@nestjs/common';
import { JwtPayloadDto } from '../common/dto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { assertDeviceVisible, deviceScope, templogScope } from '../common/scope';
import { dateFormat, parsePagination } from '../common/utils';
import { Prisma } from '../generated/prisma/client';

/** จำนวน alert ของหน้า "ล่าสุด" — ประวัติที่เหลือดูจาก `findAllNotification` */
export const MOBILE_ALERT_LIMIT = 20;
/** จำนวน alert ที่แนบต่อเครื่องในหน้าวอร์ด — ยอดจริงอยู่ที่ `notificationCount` */
export const WARD_ALERT_LIMIT = 5;

const NOTIFICATION_SELECT = {
  mcuId: true,
  message: true,
  probe: true,
  device: { select: { name: true, wardName: true, hospitalName: true } },
  createdAt: true,
} satisfies Prisma.TempLogsSelect;

/** ขอบ 24 ชม.ล่าสุด — ต้องผ่าน `dateFormat` เพราะ "createdAt" เก็บ wall-clock ไทย */
const since = (): Date => dateFormat(new Date(Date.now() - 24 * 60 * 60 * 1000));

@Injectable()
export class MobileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  /**
   * alert ใน 24 ชม.ล่าสุด ไม่เกิน `MOBILE_ALERT_LIMIT` รายการ
   * ระบุ device มา = ของเครื่องนั้นเครื่องเดียว, ไม่ระบุ = ทุกเครื่องที่ผู้ใช้เห็นได้
   */
  async findNotification(device: string, user: JwtPayloadDto) {
    if (device) await assertDeviceVisible(this.prisma, device, user);
    const scope = templogScope(user);
    // คนละ cache prefix กับ TemplogService เพราะ select คนละชุด
    const key = device ? `mobile-templog:sn:${device}` : `mobile-templog:${scope.key}`;

    return this.redis.getOrSet(key, 30, () =>
      this.prisma.tempLogs.findMany({
        take: MOBILE_ALERT_LIMIT,
        select: NOTIFICATION_SELECT,
        where: {
          ...(device ? { mcuId: device } : scope.where),
          isAlert: true,
          createdAt: { gte: since() },
        },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  /** หน้า "ดูทั้งหมด": แบ่งหน้า ไม่จำกัดเวลา (ย้อนได้เท่าที่ยังอยู่ในตาราง) */
  async findAllNotification(device: string, current: string, size: string, user: JwtPayloadDto) {
    if (device) await assertDeviceVisible(this.prisma, device, user);
    const scope = templogScope(user);
    const { page, perpage } = parsePagination(current, size, MOBILE_ALERT_LIMIT);
    const target = device ? `sn:${device}` : scope.key;
    const key = `mobile-templog:all:${target}:${page}:${perpage}`;

    return this.redis.getOrSet(key, 30, async () => {
      const where: Prisma.TempLogsWhereInput = {
        ...(device ? { mcuId: device } : scope.where),
        isAlert: true,
      };
      const [notifications, total] = await Promise.all([
        this.prisma.tempLogs.findMany({
          select: NOTIFICATION_SELECT,
          where,
          orderBy: { createdAt: 'desc' },
          take: perpage,
          skip: (page - 1) * perpage,
        }),
        this.prisma.tempLogs.count({ where }),
      ]);
      return { total, notifications };
    });
  }

  async findDeviceByWard(ward: string, user: JwtPayloadDto) {
    const scope = deviceScope(user);
    return this.redis.getOrSet(`legacy-ward:${scope.key}:${ward}`, 10, async () => {
      const devices = await this.prisma.devices.findMany({
        where: { AND: [{ ward }, scope.where ?? {}] },
        select: { id: true, sn: true, name: true, ward: true, hospital: true },
      });
      const recent = { isAlert: true, createdAt: { gte: since() } };
      // นับครั้งเดียวทุกเครื่อง เครื่องที่ไม่มี alert จะไม่มีแถวในผลลัพธ์
      const counts = await this.prisma.tempLogs.groupBy({
        by: ['mcuId'],
        where: { ...recent, mcuId: { in: devices.map((device) => device.sn) } },
        _count: { _all: true },
      });
      const countBySn = new Map(counts.map((row) => [row.mcuId, row._count._all]));
      // ถามทีละเครื่อง: `take` ใน relation ไม่กลายเป็น LIMIT (ดู DeviceService.withLatestLog)
      return Promise.all(
        devices.map(async (device) => ({
          ...device,
          notificationCount: countBySn.get(device.sn) ?? 0,
          log: await this.prisma.tempLogs.findMany({
            where: { ...recent, mcuId: device.sn },
            orderBy: { createdAt: 'desc' },
            take: WARD_ALERT_LIMIT,
          }),
        })),
      );
    });
  }
}
