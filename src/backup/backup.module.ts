import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { ObjectStorageService } from './object-storage.service';
import { ArchiveExportService } from './archive-export.service';
import { ArchiveRestoreService } from './archive-restore.service';
import { ArchiveController } from './archive.controller';
import { PG_POOL } from './backup.tokens';
import { AppConfig } from '../config/configuration';

export { PG_POOL };

/**
 * ใช้ pg Pool แยกจาก Prisma เฉพาะงาน COPY (Prisma ไม่รองรับ COPY protocol)
 * pool เล็ก ๆ 2 connection พอ เพราะงาน archive ไม่ได้รันพร้อมกันหลายตัว
 */
@Module({
  controllers: [ArchiveController],
  providers: [
    ObjectStorageService,
    ArchiveExportService,
    ArchiveRestoreService,
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppConfig>) =>
        new Pool({
          connectionString: config.get('databaseUrl', { infer: true }),
          max: 2,
          application_name: 'smtrack-legacy-archive',
        }),
    },
  ],
  exports: [ArchiveRestoreService],
})
export class BackupModule {}
