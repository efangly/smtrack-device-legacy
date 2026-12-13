import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { ArchiveExportService } from './archive-export.service';
import { ObjectStorageService } from './object-storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { AppConfig } from '../config/configuration';

function makeService(exportedRows: number, rowsInTable: number) {
  const storage = { uploadStream: jest.fn(), putJson: jest.fn(), delete: jest.fn() };
  const connect = jest.fn().mockRejectedValue(new Error('export started'));
  const prisma = {
    archiveExport: { findUnique: jest.fn().mockResolvedValue({ rowCount: exportedRows }) },
    tempLogs: { count: jest.fn().mockResolvedValue(rowsInTable) },
  };
  const service = new ArchiveExportService(
    storage as unknown as ObjectStorageService,
    prisma as unknown as PrismaService,
    {} as ConfigService<AppConfig>,
    { connect } as unknown as Pool,
  );
  return { service, storage, connect };
}

describe('ArchiveExportService.exportMonth เมื่อเคย export แล้ว', () => {
  it.each([
    ['ถูกลบไปบางส่วน', 4],
    ['ถูกลบหมด', 0],
  ])('ตอบ 409 และไม่แตะไฟล์เดิมเมื่อแถว%s', async (_, remaining) => {
    const { service, storage, connect } = makeService(10, remaining);

    await expect(service.exportMonth('2026-01')).rejects.toBeInstanceOf(ConflictException);

    expect(connect).not.toHaveBeenCalled();
    expect(storage.uploadStream).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it.each([10, 12])('export ซ้ำได้เมื่อมีแถวครบ (%i)', async (rows) => {
    const { service, connect } = makeService(10, rows);

    await expect(service.exportMonth('2026-01')).rejects.toThrow('export started');

    expect(connect).toHaveBeenCalled();
  });
});
