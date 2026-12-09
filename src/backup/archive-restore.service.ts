import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { ObjectStorageService } from './object-storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { PG_POOL } from './backup.tokens';
import { AppConfig } from '../config/configuration';
import { ArchiveMeta, LOG_COLUMNS } from './archive-export.service';
import {
  ARCHIVE_KEY_PATTERN,
  ARCHIVE_PREFIX,
  archiveObjectKey,
  isMonthString,
  metaObjectKey,
  monthRange,
  MonthString,
} from './archive.util';

export interface RestoreResult {
  month: MonthString;
  rowCount: number;
  objectKey: string;
}

@Injectable()
export class ArchiveRestoreService {
  private readonly logger = new Logger(ArchiveRestoreService.name);

  constructor(
    private readonly storage: ObjectStorageService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig>,
    @Inject(PG_POOL) private readonly pool: Pool,
  ) {}

  /** เดือนที่มี backup อยู่บน object storage พร้อมให้ restore */
  async listAvailable(): Promise<{ month: string; sizeBytes: number; restored: boolean }[]> {
    const [objects, restored] = await Promise.all([
      this.storage.list(ARCHIVE_PREFIX),
      this.prisma.archiveRestore.findMany({ select: { month: true } }),
    ]);
    const restoredSet = new Set(restored.map((r) => r.month.toISOString().slice(0, 7)));

    return objects
      .filter((o) => o.key.endsWith('.csv.gz'))
      .map((o) => {
        const m = o.key.match(ARCHIVE_KEY_PATTERN);
        return m ? { month: m[1], sizeBytes: o.size, restored: restoredSet.has(m[1]) } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.month.localeCompare(b.month));
  }

  /**
   * ดึงข้อมูลเดือนที่ระบุจาก object storage กลับเข้า TempLogArchive
   * ทั้งเดือนเป็น transaction เดียว: เข้าครบทั้งเดือนหรือไม่เข้าเลย
   */
  async restoreMonth(month: MonthString): Promise<RestoreResult> {
    this.assertValidMonth(month);
    const { from, to } = monthRange(month);

    // กัน restore เดือนที่ข้อมูลดิบยังอยู่ใน TempLogs — view "TempLogsAll" เป็น UNION ALL
    // ถ้าเดือนเดียวกันมีทั้งสองตาราง รายงานทุกตัวที่อ่านผ่าน view จะนับซ้ำเงียบ ๆ
    // ตัดสินจากแถวที่มีอยู่จริง ไม่ใช่จากอายุ: chunk กว้าง 30 วันจึงยังมีแถวค้างได้หลังพ้น retention
    const stillInTable = await this.prisma.tempLogs.count({
      where: { createdAt: { gte: from, lt: to } },
    });
    if (stillInTable > 0) {
      throw new BadRequestException(
        `เดือน ${month} ยังมีข้อมูล ${stillInTable} แถวในตาราง TempLogs — query จากตารางได้โดยตรง`,
      );
    }

    const already = await this.prisma.archiveRestore.findUnique({ where: { month: from } });
    if (already) {
      throw new ConflictException(`เดือน ${month} ถูก restore ไว้แล้ว (${already.rowCount} rows)`);
    }

    const key = archiveObjectKey(month);
    if (!(await this.storage.exists(key))) {
      throw new NotFoundException(`ไม่พบ backup ของเดือน ${month} (${key})`);
    }

    // ต้องอ่าน meta ก่อน COPY เพราะลำดับคอลัมน์ของไฟล์ถูกกำหนดจาก meta.columns
    // ไฟล์ที่ export ไว้ก่อนมีฟิลด์นี้จะถอยไปใช้ LOG_COLUMNS ชุดปัจจุบันแทน
    const meta = (await this.storage.exists(metaObjectKey(month)))
      ? await this.storage.getJson<ArchiveMeta>(metaObjectKey(month))
      : undefined;
    const fileColumns = meta?.columns ?? LOG_COLUMNS;

    this.logger.log(`restoring ${month} from s3://${this.storage.bucket}/${key}`);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const columns = fileColumns.map((c) => `"${c}"`).join(', ');
      const ingest = client.query(
        copyFrom(`COPY "TempLogArchive" (${columns}) FROM STDIN WITH (FORMAT csv, HEADER)`),
      );
      const objectStream = await this.storage.getStream(key);
      await pipeline(objectStream, createGunzip(), ingest);
      const rowCount = Number(ingest.rowCount ?? 0);

      // ตรวจกับ metadata ที่เขียนไว้ตอน export (ถ้ามี) — กันไฟล์ถูกตัดกลางทาง
      if (meta && meta.rowCount !== rowCount) {
        throw new Error(`restore ${month} mismatch: meta=${meta.rowCount}, inserted=${rowCount}`);
      }

      // ส่งเป็น 'YYYY-MM-01' ไม่ใช่ Date object ด้วยเหตุผลเดียวกับใน removeMonth:
      // Date จะถูก serialize ตาม TZ ของ process ซึ่งบน timezone ฝั่งลบอาจกลายเป็นวันก่อนหน้า
      // แล้วแถวนี้จะไม่ match กับที่ Prisma อ่านกลับมา (Prisma ส่ง UTC เสมอ)
      await client.query(
        `INSERT INTO "archive_restore" ("month", "rowCount", "objectKey") VALUES ($1::date, $2, $3)`,
        [`${month}-01`, rowCount, key],
      );
      await client.query('COMMIT');

      this.logger.log(`restored ${month}: ${rowCount} rows`);
      return { month, rowCount, objectKey: key };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  /** ใช้เสร็จแล้วเคลียร์ออกจาก DB — ข้อมูลตัวจริงยังอยู่บน object storage เสมอ */
  async removeMonth(month: MonthString): Promise<{ month: MonthString; removedRows: number }> {
    this.assertValidMonth(month);
    const { from, to } = monthRange(month);

    const record = await this.prisma.archiveRestore.findUnique({ where: { month: from } });
    if (!record) throw new NotFoundException(`เดือน ${month} ไม่ได้ถูก restore อยู่`);

    // chunk interval = 1 เดือน การลบทั้งเดือนจึงตรงกับ chunk เดียวพอดี
    //
    // ⚠️ ต้องส่งเป็น ISO string + cast ::timestamp ห้ามส่ง Date object เข้ามาตรง ๆ
    // node-postgres serialize Date ด้วย timezone ของ process (TZ=Asia/Bangkok) ออกมาเป็น
    // "2025-12-01T07:00:00+07:00" พอ cast ลง `timestamp without time zone` ขอบเดือนจะเลื่อน
    // ไป 7 ชั่วโมง แล้วลบไม่ครบ (เคยหลุดไป 52 แถวตอนทดสอบ) — Prisma ส่ง UTC ให้เองจึงไม่เจอปัญหานี้
    const res = await this.pool.query(
      'DELETE FROM "TempLogArchive" WHERE "createdAt" >= $1::timestamp AND "createdAt" < $2::timestamp',
      [from.toISOString(), to.toISOString()],
    );
    await this.prisma.archiveRestore.delete({ where: { month: from } });

    return { month, removedRows: res.rowCount ?? 0 };
  }

  private assertValidMonth(month: string): asserts month is MonthString {
    if (!isMonthString(month)) {
      throw new BadRequestException(`รูปแบบเดือนไม่ถูกต้อง: "${month}" (ต้องเป็น YYYY-MM)`);
    }
  }
}
