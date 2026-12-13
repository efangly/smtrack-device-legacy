import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { DATA_TIMEZONE } from '../common/constants/timezone';
import { JwtPayloadDto } from '../common/dto';
import { assertDeviceVisible, deviceScope } from '../common/scope';

export interface GraphPoint {
  time: Date;
  temp: number | null;
  /** หนึ่งเครื่องมีได้หลายโพรบ — client ต้องแยกเส้นตามค่านี้ */
  probe: string | null;
}

export interface DailyResult {
  sn: string;
  freq?: number;
  notification?: number;
}

/**
 * ทุก query ในไฟล์นี้เคยเป็น Flux ที่ต่อ string เอง ตอนนี้เป็น SQL ของ TimescaleDB แล้ว
 *
 * ⚠️ ห้ามใส่ `+ 7 hours` ที่ไหนทั้งสิ้น
 * Flux เดิมมี `timeShift(duration: 7h)` เพราะ InfluxDB เก็บ UTC จริง เลยต้องเลื่อนตอนแสดงผล
 * แต่ Postgres ไม่ใช่กรณีนั้น: `dateFormat()` (src/common/utils/date.util.ts) เอาเวลาไทย
 * มาแปะ 'Z' แล้ว parse ฉะนั้น "createdAt" ในตารางเก็บ wall-clock ไทยอยู่แล้ว ถ้าเลื่อนอีก
 * กราฟจะเพี้ยนไป 7 ชั่วโมง
 *
 * ด้วยเหตุผลเดียวกัน การเทียบกับ "ตอนนี้" ต้องใช้ `NOW() AT TIME ZONE 'Asia/Bangkok'`
 * เพื่อแปลง "ตอนนี้" ให้เป็นหน่วยเดียวกับที่คอลัมน์เก็บไว้ (ดู src/common/constants/timezone.ts)
 * — ห้ามใช้ `NOW()` เปล่า ๆ (ขึ้นกับโซนของ DB server) และห้ามใช้ `AT TIME ZONE 'UTC'`
 */
@Injectable()
export class GraphService {
  /**
   * ความถี่ของ bucket ต่อ filter — อุปกรณ์ตระกูล TMS ส่งถี่กว่า จึงรวมหยาบกว่า 1 ขั้น
   * เพื่อไม่ให้กราฟช่วงยาวมีจุดเยอะจนวาดช้า (ค่าตรงกับ aggregateWindow ของ Flux เดิม)
   * `null` = ไม่รวม bucket คืนจุดดิบ
   */
  private static readonly BUCKETS: Record<string, { tms: string; other: string } | null> = {
    day: null,
    week: { tms: '30 minutes', other: '15 minutes' },
    month: { tms: '1 hour', other: '30 minutes' },
    range: { tms: '1 hour', other: '30 minutes' },
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async findAll(sn: string, filter: string, user: JwtPayloadDto): Promise<GraphPoint[]> {
    if (!sn) throw new BadRequestException('Invalid sn');
    if (!filter) throw new BadRequestException('Invalid filter');

    await assertDeviceVisible(this.prisma, sn, user);
    const cacheKey = `device_legacy_graph:${sn}:${filter}`;
    return this.redis.getOrSet(cacheKey, 1800, () => this.queryPoints(sn, filter));
  }

  /**
   * ⚠️ `GROUP BY 1, 3 / ORDER BY 1` เป็นเลขลำดับคอลัมน์โดยตั้งใจ ห้ามเปลี่ยนกลับไปเป็น `GROUP BY time`
   *
   * ตาราง TempLogs มีคอลัมน์ชื่อ `time` (text, เก็บ "HH:MM:SS" ที่อุปกรณ์ส่งมา) อยู่จริง
   * ใน Postgres ชื่อคอลัมน์ต้นทางมีลำดับความสำคัญเหนือ output alias ตอน resolve GROUP BY
   * `GROUP BY time` จึงไปจับคอลัมน์ text ตัวนั้นแทน bucket แล้วพังด้วย error 42803
   * (`"TempLogs.createdAt" must appear in the GROUP BY clause`)
   */
  private queryPoints(sn: string, filter: string): Promise<GraphPoint[]> {
    const bucketFor = (preset: string): string => {
      const spec = GraphService.BUCKETS[preset]!;
      return sn.startsWith('TMS') ? spec.tms : spec.other;
    };

    if (filter === 'day') {
      // ช่วงสั้น คืนจุดดิบ เหมือน Flux เดิมที่เคส 'day' ไม่ได้เรียก aggregateWindow
      return this.prisma.$queryRaw<GraphPoint[]>`
        SELECT "createdAt" AS time, "tempValue" AS temp, "probe"
        FROM "TempLogs"
        WHERE "mcuId" = ${sn}
          AND "createdAt" >= (NOW() AT TIME ZONE ${DATA_TIMEZONE}) - INTERVAL '1 day'
        ORDER BY "createdAt" ASC
      `;
    }

    if (filter === 'week' || filter === 'month') {
      const bucket = bucketFor(filter);
      const span = filter === 'week' ? '7 days' : '1 month';
      return this.prisma.$queryRaw<GraphPoint[]>`
        SELECT time_bucket(${bucket}::interval, "createdAt") AS time,
               first("tempValue", "createdAt") AS temp,
             "probe"
        FROM "TempLogs"
        WHERE "mcuId" = ${sn}
          AND "createdAt" >= (NOW() AT TIME ZONE ${DATA_TIMEZONE}) - ${span}::interval
        GROUP BY 1, 3
        ORDER BY 1 ASC, 3
      `;
    }

    // ที่เหลือคือช่วงวันที่ "YYYY-MM-DD,YYYY-MM-DD" (QueryGraphDto validate รูปแบบมาแล้ว)
    const [from, to] = filter.split(',');
    if (!from || !to) throw new BadRequestException('Invalid filter');
    const bucket = bucketFor('range');
    return this.prisma.$queryRaw<GraphPoint[]>`
      SELECT time_bucket(${bucket}::interval, "createdAt") AS time,
             first("tempValue", "createdAt") AS temp,
             "probe"
      FROM "TempLogs"
      WHERE "mcuId" = ${sn}
        AND "createdAt" >= ${`${from}T00:00:00Z`}::timestamp
        AND "createdAt" <  ${`${to}T00:00:00Z`}::timestamp + INTERVAL '1 day'
      GROUP BY 1, 3
      ORDER BY 1 ASC, 3
    `;
  }

  /**
   * รายงานรายวันต่ออุปกรณ์:
   *  - `freq`         จำนวนช่วง 5 นาทีที่อุปกรณ์ส่ง log เกิน 5 ครั้ง (สัญญาณว่ายิงถี่ผิดปกติ)
   *  - `notification` จำนวน alert ที่เกิดขึ้นวันนั้น
   * เครื่องตระกูล TMS ถูกตัดออกจากฝั่ง `freq` เหมือนเดิม เพราะปกติมันส่งถี่อยู่แล้ว
   *
   * TODO: ตอน volume โตกว่านี้ ควรทำเป็น continuous aggregate ของ TimescaleDB
   * แทนการสแกน chunk ทั้งวันใหม่ทุกครั้งที่เรียก
   */
  async dailyResult(date: string, user: JwtPayloadDto): Promise<DailyResult[]> {
    const all = await this.dailyResultOfAllDevices(date);
    const { where } = deviceScope(user);
    if (!where) return all;
    const devices = await this.prisma.devices.findMany({ where, select: { sn: true } });
    const visible = new Set(devices.map((device) => device.sn));
    return all.filter((row) => visible.has(row.sn));
  }

  private async dailyResultOfAllDevices(date: string): Promise<DailyResult[]> {
    return this.redis.getOrSet(`device_legacy_daily:${date}`, 1800, async () => {
      const from = `${date}T00:00:00Z`;

      const [requests, notifications] = await Promise.all([
        this.prisma.$queryRaw<{ sn: string; freq: bigint }[]>`
          SELECT "mcuId" AS sn, COUNT(*) AS freq
          FROM (
            SELECT "mcuId"
            FROM "TempLogs"
            WHERE "createdAt" >= ${from}::timestamp
              AND "createdAt" <  ${from}::timestamp + INTERVAL '1 day'
              AND "mcuId" NOT LIKE 'TMS%'
            GROUP BY "mcuId", time_bucket(INTERVAL '5 minutes', "createdAt")
            HAVING COUNT(*) > 5
          ) buckets
          GROUP BY "mcuId"
        `,
        this.prisma.$queryRaw<{ sn: string; notification: bigint }[]>`
          SELECT "mcuId" AS sn, COUNT(*) AS notification
          FROM "TempLogs"
          WHERE "isAlert" = true
            AND "createdAt" >= ${from}::timestamp
            AND "createdAt" <  ${from}::timestamp + INTERVAL '1 day'
          GROUP BY "mcuId"
        `,
      ]);

      const result = new Map<string, DailyResult>();
      for (const r of requests) {
        result.set(r.sn, { sn: r.sn, freq: Number(r.freq) });
      }
      for (const n of notifications) {
        const existing = result.get(n.sn);
        if (existing) {
          existing.notification = Number(n.notification);
        } else {
          result.set(n.sn, { sn: n.sn, notification: Number(n.notification) });
        }
      }
      return [...result.values()];
    });
  }
}
