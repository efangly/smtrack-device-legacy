import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { CreateDeviceDto } from './dto/create-device.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { dateFormat } from '../common/utils';
import { JwtPayloadDto } from '../common/dto';
import { Prisma } from '../generated/prisma/client';
import { assertDeviceVisible, deviceScope } from '../common/scope';
import { OnlineDto } from './dto/online.dto';

/**
 * `token` คือความลับที่อุปกรณ์ใช้ส่ง log — ห้ามหลุดไปกับ response ของผู้ใช้
 * ช่องทางเดียวที่คืนค่านี้คือ `getToken` (สำหรับติดตั้งเครื่อง)
 */
function withoutToken<T extends { token?: unknown }>(device: T): Omit<T, 'token'> {
  const copy = { ...device };
  delete copy.token;
  return copy;
}

/** เพดาน log ของ `GET /device/:sn` */
export const DEVICE_LOG_LIMIT = 1000;

@Injectable()
export class DeviceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService<AppConfig>,
  ) {}
  async create(deviceDto: CreateDeviceDto) {
    const device = await this.prisma.devices.findUnique({ where: { sn: deviceDto.sn } });
    if (device) throw new BadRequestException('Device already exists');
    const seq = await this.prisma.devices.findMany({ take: 1, orderBy: { seq: 'desc' } });
    deviceDto.seq = seq.length === 0 ? 1 : seq[0].seq + 1;
    deviceDto.token = this.jwtService.sign(
      {
        sn: deviceDto.sn,
        ward: deviceDto.ward,
        hospital: deviceDto.hospital,
      },
      {
        secret: this.config.get('deviceSecret', { infer: true }),
      },
    );
    deviceDto.serial = deviceDto.sn;
    const now = dateFormat(new Date());
    deviceDto.createdAt = now;
    deviceDto.updatedAt = now;
    const result = await this.prisma.devices.create({ data: deviceDto });
    await this.redis.delByPattern('device_legacy*');
    return withoutToken(result);
  }

  async getToken(sn: string, user: JwtPayloadDto) {
    await assertDeviceVisible(this.prisma, sn, user);
    const device = await this.prisma.devices.findUnique({
      where: { sn },
      select: { sn: true, token: true },
    });
    if (!device) throw new NotFoundException('Device not found');
    return device;
  }

  async findAll(
    filter: string,
    wardId: string,
    page: string,
    perpage: string,
    user: JwtPayloadDto,
  ) {
    const scope = deviceScope(user);
    const pageNum = Number.isNaN(parseInt(page)) || !page ? 1 : parseInt(page);
    const perPageNum = Number.isNaN(parseInt(perpage)) || !perpage ? 10 : parseInt(perpage);
    const key = `device_legacy:list:${scope.key}:${wardId ?? ''}:${pageNum}:${perPageNum}`;
    if (!filter) {
      const cache = await this.redis.get(key);
      if (cache) return JSON.parse(cache);
    }

    // `ward` และ `filter` ที่ client ส่งมาทำได้แค่ทำให้แคบลง — สิทธิ์ต้อง AND อยู่เสมอ
    const where: Prisma.DevicesWhereInput = {
      AND: [
        scope.where ?? { NOT: { hospital: '0' } },
        wardId ? { OR: [{ ward: wardId }, { hospital: wardId }] } : {},
        filter
          ? {
              OR: [
                { name: { contains: filter } },
                { sn: { contains: filter } },
                { wardName: { contains: filter } },
                { hospitalName: { contains: filter } },
              ],
            }
          : {},
      ],
    };
    const [devices, total] = await this.prisma.$transaction([
      this.prisma.devices.findMany({
        skip: (pageNum - 1) * perPageNum,
        take: perPageNum,
        where,
        select: {
          id: true,
          sn: true,
          name: true,
          ward: true,
          wardName: true,
          hospital: true,
          hospitalName: true,
          maxTemp: true,
          minTemp: true,
          adjTemp: true,
          record: true,
          serial: true,
          online: true,
        },
        orderBy: { seq: 'asc' },
      }),
      this.prisma.devices.count({ where }),
    ]);
    const result = { total, devices: await this.withLatestLog(devices) };
    if (devices.length > 0 && !filter) await this.redis.set(key, JSON.stringify(result), 10);
    return result;
  }

  /**
   * แนบ log ปกติล่าสุดให้แต่ละเครื่อง
   *
   * ต้องถามทีละเครื่อง: `log: { take: 1 }` ใน select ไม่ได้กลายเป็น LIMIT ใน SQL
   * Prisma จะโหลด log ทั้งหมดของทุกเครื่องมาตัดในหน่วยความจำ
   * แต่ละ query ใช้ index ("mcuId", "createdAt" DESC)
   */
  private withLatestLog<T extends { sn: string }>(devices: T[]) {
    return Promise.all(
      devices.map(async (device) => {
        const latest = await this.prisma.tempLogs.findFirst({
          where: { mcuId: device.sn, isAlert: false },
          orderBy: { createdAt: 'desc' },
        });
        return { ...device, log: latest ? [latest] : [] };
      }),
    );
  }

  async findOne(id: string, user: JwtPayloadDto) {
    await assertDeviceVisible(this.prisma, id, user);
    const cache = await this.redis.get(`device_legacy:one:${id}`);
    if (cache) return JSON.parse(cache);
    const device = await this.prisma.devices.findUnique({
      where: { sn: id },
      select: {
        id: true,
        sn: true,
        name: true,
        ward: true,
        wardName: true,
        hospital: true,
        hospitalName: true,
        maxTemp: true,
        minTemp: true,
        adjTemp: true,
        record: true,
        serial: true,
        online: true,
      },
    });
    if (!device) throw new NotFoundException('Device not found');
    // ถามแยกเพื่อให้เป็น LIMIT จริง (ดู withLatestLog)
    const log = await this.prisma.tempLogs.findMany({
      where: { mcuId: device.sn, isAlert: false },
      orderBy: { createdAt: 'desc' },
      take: DEVICE_LOG_LIMIT,
    });
    const result = { ...device, log };
    await this.redis.set(`device_legacy:one:${id}`, JSON.stringify(result), 15);
    return result;
  }

  async getDeviceList(user: JwtPayloadDto) {
    const scope = deviceScope(user);
    const key = `device_legacy:names:${scope.key}`;
    const cache = await this.redis.get(key);
    if (cache) return JSON.parse(cache);
    const result = await this.prisma.devices.findMany({
      where: scope.where ?? { NOT: { hospital: '0' } },
      select: {
        id: true,
        sn: true,
        seq: true,
        name: true,
        ward: true,
        wardName: true,
        hospital: true,
        hospitalName: true,
      },
      orderBy: { seq: 'asc' },
    });
    if (result.length > 0) await this.redis.set(key, JSON.stringify(result), 10);
    return result;
  }

  async update(sn: string, deviceDto: UpdateDeviceDto) {
    deviceDto.updatedAt = dateFormat(new Date());
    const device = await this.prisma.devices.update({ where: { sn }, data: deviceDto });
    await this.redis.delByPattern('device_legacy*');
    return withoutToken(device);
  }

  async handleOnlineStatus(payload: OnlineDto) {
    const now = dateFormat(new Date());
    console.log(`Device SN: ${payload.id} is now ${payload.status} at ${now}`);
    const data: UpdateDeviceDto = {
      online: payload.status === 'client.connected' ? true : false,
      updatedAt: now,
    };
    await this.update(payload.id, data);
  }

  async remove(id: string) {
    await this.prisma.devices.delete({ where: { sn: id } });
    await this.redis.delByPattern('device_legacy*');
    return 'Device deleted successfully';
  }
}
