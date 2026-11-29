import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { Pool } from 'pg';
import { to as copyTo } from 'pg-copy-streams';
import { createGzip } from 'node:zlib';
import { createHash, Hash } from 'node:crypto';
import { PassThrough, Transform, TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ObjectStorageService } from './object-storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { PG_POOL } from './backup.tokens';
import { AppConfig } from '../config/configuration';
import {
  archiveObjectKey,
  isMonthString,
  metaObjectKey,
  monthRange,
  MonthString,
} from './archive.util';

export interface ArchiveMeta {
  month: MonthString;
  rowCount: number;
  /** ของ CSV ก่อน gzip */
  sha256: string;
  exportedAt: string;
  /**
   * ลำดับคอลัมน์ที่อยู่ในไฟล์ CSV
   *
   * `COPY ... FROM STDIN` อ่านไฟล์ตามลำดับคอลัมน์ที่ระบุใน statement **ไม่ได้อ่านจากบรรทัด header**
   * ถ้าไม่บันทึกลำดับไว้ วันที่ schema เพิ่มคอลัมน์ใหม่ ไฟล์ที่ export ไว้ก่อนหน้าจะ restore
   * ไม่ได้อีกเลย (บทเรียนจากโปรเจค backend ตอนเพิ่ม device_id)
   */
  columns?: readonly string[];
}

/**
 * ลำดับคอลัมน์ของไฟล์ archive — ใช้ทั้งขา export และขา restore
 *
 * ⚠️ ห้ามแทรก/สลับตำแหน่งของคอลัมน์เดิม ต่อท้ายได้อย่างเดียว ไฟล์เก่าที่ไม่มี `columns`
 * ใน meta จะถูก restore ตามลำดับนี้ (ดู archive-restore.service.ts)
 */
export const LOG_COLUMNS = [
  'id',
  'mcuId',
  'internet',
  'door',
  'plugin',
  'tempValue',
  'realValue',
  'date',
  'time',
  'isAlert',
  'message',
  'probe',
  'createdAt',
  'updatedAt',
] as const;

/** Transform ที่นับจำนวนบรรทัดและคำนวณ sha256 ระหว่างที่ข้อมูลไหลผ่าน (ไม่ buffer ทั้งไฟล์) */
class CsvStats extends Transform {
  lines = 0;
  readonly hash: Hash = createHash('sha256');

  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    for (const byte of chunk) if (byte === 0x0a) this.lines++;
    this.hash.update(chunk);
    cb(null, chunk);
  }
}

@Injectable()
export class ArchiveExportService {
  private readonly logger = new Logger(ArchiveExportService.name);

  constructor(
    private readonly storage: ObjectStorageService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  /**
   * ตี 3 ของวันที่ 1 ทุกเดือน — export เดือนที่อายุครบ (ARCHIVE_RETENTION_MONTHS - 1)
   * เหลือ buffer อีก 1 เดือนก่อน TimescaleDB retention policy จะ drop chunk จริง
   */
  @Cron('0 3 1 * *')
  async exportDueMonth(): Promise<void> {
    const retentionMonths = this.config.get('archive.retentionMonths', { infer: true })!;
    const now = new Date();
    const target = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (retentionMonths - 1), 1),
    );
    const month = target.toISOString().slice(0, 7) as MonthString;
    try {
      await this.exportMonth(month);
    } catch (err) {
      this.logger.error(`export ${month} failed`, err as Error);
      throw err;
    }
  }

  /** export เดือนที่ระบุ (เรียกซ้ำได้ปลอดภัย: เขียนทับ object เดิมแล้วตรวจใหม่) */
  async exportMonth(month: MonthString): Promise<ArchiveMeta> {
    if (!isMonthString(month)) {
      throw new BadRequestException(`รูปแบบเดือนไม่ถูกต้อง: "${month}" (ต้องเป็น YYYY-MM)`);
    }
    const { from, to } = monthRange(month);
    const key = archiveObjectKey(month);
    this.logger.log(`exporting ${month} -> s3://${this.storage.bucket}/${key}`);

    const client = await this.pool.connect();
    try {
      const columns = LOG_COLUMNS.map((c) => `"${c}"`).join(', ');
      // ใช้ pg Pool ตรง ๆ ไม่ผ่าน Prisma เพราะ Prisma ไม่รองรับ COPY protocol
      // ค่า from/to ประกอบเป็น literal ได้ปลอดภัยเพราะ monthRange() คืน Date จาก regex
      // ที่ validate แล้ว ไม่ได้มาจาก input ดิบ (และ COPY ไม่รับ parameter binding อยู่ดี)
      const copyStream = client.query(
        copyTo(
          `COPY (
             SELECT ${columns}
             FROM "TempLogs"
             WHERE "createdAt" >= '${from.toISOString()}' AND "createdAt" < '${to.toISOString()}'
             ORDER BY "mcuId", "createdAt"
           ) TO STDOUT WITH (FORMAT csv, HEADER)`,
        ),
      );

      const stats = new CsvStats();
      const body = new PassThrough();
      const uploadDone = this.storage.uploadStream(key, body, 'application/gzip');
      await pipeline(copyStream, stats, createGzip({ level: 6 }), body);
      await uploadDone;

      const rowCount = Math.max(0, stats.lines - 1); // หัก header 1 บรรทัด

      const dbCount = await this.prisma.tempLogs.count({
        where: { createdAt: { gte: from, lt: to } },
      });
      if (dbCount !== rowCount) {
        await this.storage.delete(key); // อย่าปล่อยไฟล์ที่ข้อมูลไม่ครบค้างไว้ให้เข้าใจผิดว่า backup แล้ว
        throw new Error(`row count mismatch for ${month}: db=${dbCount}, file=${rowCount}`);
      }

      const meta: ArchiveMeta = {
        month,
        rowCount,
        sha256: stats.hash.digest('hex'),
        exportedAt: new Date().toISOString(),
        columns: LOG_COLUMNS,
      };
      await this.storage.putJson(metaObjectKey(month), meta);

      await this.prisma.archiveExport.upsert({
        where: { month: from },
        create: { month: from, rowCount, objectKey: key, sha256: meta.sha256 },
        update: { rowCount, objectKey: key, sha256: meta.sha256, createdAt: new Date() },
      });

      this.logger.log(`exported ${month}: ${rowCount} rows, sha256=${meta.sha256.slice(0, 12)}…`);
      return meta;
    } finally {
      client.release();
    }
  }
}
