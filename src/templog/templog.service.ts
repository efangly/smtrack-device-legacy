import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CreateTemplogDto } from './dto/create-templog.dto';
import { UpdateTemplogDto } from './dto/update-templog.dto';
import { PrismaService } from '../prisma/prisma.service';
import { dateFormat } from '../common/utils';
import { DevicePayloadDto, JwtPayloadDto } from '../common/dto';
import { Prisma } from '../generated/prisma/client';
import { RedisService } from '../redis/redis.service';
import { AppConfig } from '../config/configuration';

/** เกินจำนวนนี้ใน 5 นาที = ปฏิเสธ request (อุปกรณ์ตระกูล TMS ได้รับการยกเว้น) */
const RATE_LIMIT_PER_WINDOW = 50;

@Injectable()
export class TemplogService {
  private readonly logger = new Logger(TemplogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly config: ConfigService<AppConfig>,
  ) {}

  /**
   * เดิมเมธอดนี้แค่ `emit` เข้า RabbitMQ แล้วให้ consumer ภายนอกเขียนลง Postgres + InfluxDB
   * ตอนนี้เขียนลง TimescaleDB ตรง ๆ — สิ่งที่ตอบกลับไปคือแถวที่ commit แล้วจริง ๆ
   * ไม่ใช่แค่ payload ที่เพิ่งโยนเข้าคิว
   */
  async create(templogDto: CreateTemplogDto, device: DevicePayloadDto) {
    await this.enforceRateLimit(device);

    const { internet, door, plugin } = this.parseStatus(templogDto.status, device.id);
    const now = dateFormat(new Date());

    const templog = await this.prisma.tempLogs.create({
      data: {
        mcuId: device.id.trim(),
        internet,
        door,
        plugin,
        tempValue: templogDto.tempValue,
        realValue: templogDto.realValue,
        date: templogDto.date,
        time: templogDto.time,
        isAlert: templogDto.isAlert,
        message: templogDto.message,
        // ไม่ได้สลับกันผิด: `mcuId` ที่อุปกรณ์ส่งมาคือหมายเลข probe ส่วน mcuId จริงมาจาก JWT
        probe: templogDto.mcuId.trim(),
        createdAt: now,
        updatedAt: now,
      },
    });

    await this.redis.delByPattern('templog*');
    return templog;
  }

  /**
   * `status` เป็นสตริงที่ 3 ตัวท้ายเป็น bit flag: [internet][door][plugin]
   *   internet: '1' = ออนไลน์
   *   door:     '0' = ประตูเปิด   (กลับด้าน)
   *   plugin:   '0' = เสียบปลั๊ก  (กลับด้าน)
   *
   * ของเดิมเป็น switch 8 เคสที่ไล่แจกแจงทุก combination — ตารางนั้นสรุปได้เป็น 3 บรรทัด
   * ข้างล่างนี้ (ตรวจแล้วว่าให้ผลตรงกันครบทั้ง 8 เคส ดู templog.service.spec.ts)
   *
   * ⚠️ เปลี่ยนพฤติกรรมโดยตั้งใจ: ของเดิม status ที่ parse ไม่ได้ (เช่น "AAAAAxyz") จะหลุด
   * ไปเป็น internet=false, door=false, plugin=false เงียบ ๆ ซึ่งแปลว่า "ทุกอย่างปกติ" —
   * firmware พังแล้วระบบกลับรายงานว่าไม่มีปัญหา ซึ่งอันตรายกว่าการปฏิเสธ request ไปตรง ๆ
   */
  private parseStatus(status: string | undefined, deviceId: string) {
    const bits = status?.slice(-3);
    if (!bits || !/^[01]{3}$/.test(bits)) {
      throw new BadRequestException(`${deviceId} Invalid status format`);
    }
    return {
      internet: bits[0] === '1',
      door: bits[1] === '0',
      plugin: bits[2] === '0',
    };
  }

  private async enforceRateLimit(device: DevicePayloadDto): Promise<void> {
    const count = await this.redis.canRequest(device.id);
    if (count <= RATE_LIMIT_PER_WINDOW || device.id.startsWith('TMS')) return;

    // แจ้ง Slack ครั้งเดียวตอนข้ามเส้นพอดี ไม่งั้นจะสแปมทุก request ที่เหลือในหน้าต่างนั้น
    if (count === RATE_LIMIT_PER_WINDOW + 1) {
      void this.notifySlack(`${device.id}: Too many requests\nHospitalID: ${device.hosId}`);
    }
    throw new HttpException(`${device.id}: Too many requests`, HttpStatus.TOO_MANY_REQUESTS);
  }

  /** best-effort — Slack ล่มไม่ควรทำให้ request ของ device พังตามไปด้วย */
  private async notifySlack(text: string): Promise<void> {
    const webhook = this.config.get('slackWebhook', { infer: true });
    if (!webhook) return;
    try {
      await fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
    } catch (err) {
      this.logger.warn(`Slack notify failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async findAll(current: string, total: string, user: JwtPayloadDto) {
    const page = parseInt(current) || 1;
    const perpage = parseInt(total) || 10;
    const { conditions, key } = this.findCondition(user);

    return this.redis.getOrSet(`${key}${page}${perpage}`, 30, () =>
      this.prisma.tempLogs.findMany({
        take: perpage,
        skip: (page - 1) * perpage,
        select: {
          mcuId: true,
          message: true,
          createdAt: true,
          device: { select: { serial: true } },
        },
        where: conditions,
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  /**
   * ประวัติ alert — เดิมอ่านจาก measurement `templog-alert` ของ InfluxDB
   * ตอนนี้อ่านจาก TempLogs ตรง ๆ โดยใช้เงื่อนไขสิทธิ์ชุดเดียวกับ findAll (findCondition)
   * แทนที่จะไล่เขียน logic แยกตาม role ซ้ำอีกรอบแบบที่ Flux query เดิมทำ
   *
   * `filter` = 'YYYY-MM-DD' ดูย้อนหลังเฉพาะวันนั้น, ไม่ใส่ = 24 ชั่วโมงล่าสุด
   */
  async findHistory(user: JwtPayloadDto, filter?: string) {
    const { conditions, key } = this.findCondition(user);

    let range: Prisma.DateTimeFilter;
    if (filter) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(filter)) {
        throw new BadRequestException('filter must be YYYY-MM-DD');
      }
      const from = new Date(`${filter}T00:00:00Z`);
      const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
      range = { gte: from, lt: to };
    } else {
      // ต้องใช้ dateFormat() ไม่ใช่ new Date(...) เปล่า ๆ — "createdAt" เก็บ wall-clock ไทย
      // การเทียบกับ instant UTC จริงจะเลื่อนหน้าต่างไป 7 ชั่วโมง (กลายเป็นย้อนหลัง 31 ชม.)
      range = { gte: dateFormat(new Date(Date.now() - 24 * 60 * 60 * 1000)) };
    }

    return this.redis.getOrSet(`templog-history:${key}:${filter ?? 'recent'}`, 30, () =>
      this.prisma.tempLogs.findMany({
        select: {
          mcuId: true,
          message: true,
          probe: true,
          createdAt: true,
          device: { select: { name: true, wardName: true, hospitalName: true } },
        },
        where: { ...conditions, createdAt: range },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async findDashboard(ward?: string) {
    const [temp, door, plug] = await this.prisma.$transaction([
      this.prisma.tempLogs.count({
        where: ward ? { isAlert: true, device: { ward } } : { isAlert: true },
      }),
      this.prisma.tempLogs.count({
        where: ward ? { door: true, device: { ward } } : { door: true },
      }),
      this.prisma.tempLogs.count({
        where: ward ? { plugin: true, device: { ward } } : { plugin: true },
      }),
    ]);
    return { temp, door, plug };
  }

  async findOne(sn: string) {
    return this.redis.getOrSet(`templog:${sn}`, 30, () =>
      this.prisma.tempLogs.findMany({
        where: { mcuId: sn },
        orderBy: { createdAt: 'desc' },
      }),
    );
  }

  async update(id: string, templogDto: UpdateTemplogDto) {
    templogDto.updatedAt = dateFormat(new Date());
    const result = await this.prisma.tempLogs.update({ where: { id }, data: templogDto });
    await this.redis.delByPattern('templog*');
    return result;
  }

  async remove(id: string) {
    const result = await this.prisma.tempLogs.delete({ where: { id } });
    await this.redis.delByPattern('templog*');
    return result;
  }

  /** ขอบเขตข้อมูลที่ user แต่ละ role มองเห็นได้ + cache key prefix ที่คู่กัน */
  private findCondition(user: JwtPayloadDto): {
    conditions: Prisma.TempLogsWhereInput;
    key: string;
  } {
    switch (user.role) {
      case 'LEGACY_USER':
        return {
          conditions: { isAlert: true, device: { ward: user.wardId } },
          key: `templog:${user.wardId}`,
        };
      case 'LEGACY_ADMIN':
      case 'ADMIN':
        return {
          conditions: { isAlert: true, device: { hospital: user.hosId } },
          key: `templog:${user.hosId}`,
        };
      case 'SERVICE':
        return {
          conditions: { isAlert: true, NOT: { device: { hospital: 'HID-DEVELOPMENT' } } },
          key: 'templog:HID-DEVELOPMENT',
        };
      default:
        return { conditions: { isAlert: true }, key: 'templog' };
    }
  }
}
