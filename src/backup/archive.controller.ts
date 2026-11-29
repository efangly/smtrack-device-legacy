import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ArchiveExportService } from './archive-export.service';
import { ArchiveRestoreService } from './archive-restore.service';
import { MonthString } from './archive.util';
import { JwtAuthGuard, RolesGuard } from '../common/guards';
import { Roles } from '../common/decorators';
import { Role } from '../common/enums/role.enum';

/**
 * งาน admin ล้วน ๆ — export ปกติวิ่งด้วย cron อยู่แล้ว endpoint พวกนี้ไว้สำหรับ
 * export ย้อนหลัง / ดึงข้อมูลเก่ากลับมาดูเป็นครั้งคราว
 *
 * ทุก route ต้องผ่าน guard: restore/remove แตะข้อมูลระดับเดือนทั้งก้อน
 */
@ApiTags('backup')
@ApiBearerAuth('jwt')
@Controller('backup')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.SUPER, Role.SERVICE)
export class ArchiveController {
  constructor(
    private readonly exportService: ArchiveExportService,
    private readonly restoreService: ArchiveRestoreService,
  ) {}

  @Get('months')
  @ApiOperation({ summary: 'รายชื่อเดือนที่มีไฟล์ backup อยู่บน object storage' })
  listAvailable() {
    return this.restoreService.listAvailable();
  }

  @Post('exports/:month')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'export เดือนที่ระบุ (YYYY-MM) ขึ้น object storage' })
  exportMonth(@Param('month') month: MonthString) {
    return this.exportService.exportMonth(month);
  }

  @Post('restores/:month')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'ดึงเดือนที่ระบุกลับเข้า TempLogArchive' })
  restoreMonth(@Param('month') month: MonthString) {
    return this.restoreService.restoreMonth(month);
  }

  @Delete('restores/:month')
  @ApiOperation({ summary: 'ลบเดือนที่ restore ไว้ออกจาก TempLogArchive (ไฟล์บน storage ยังอยู่)' })
  removeMonth(@Param('month') month: MonthString) {
    return this.restoreService.removeMonth(month);
  }
}
