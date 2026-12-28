import { Controller, Get, Param, UseGuards, Request, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { MobileService } from './mobile.service';
import { JwtAuthGuard } from '../common/guards';
import { JwtPayloadDto } from '../common/dto';

@ApiTags('mobile')
@ApiBearerAuth('jwt')
@Controller('mobile')
@UseGuards(JwtAuthGuard)
export class MobileController {
  constructor(private readonly mobileService: MobileService) {}

  @Get()
  async findAll(@Query('device') device: string, @Request() req: { user: JwtPayloadDto }) {
    return this.mobileService.findNotification(device, req.user);
  }

  // ต้องประกาศก่อน `:ward` ไม่งั้น "notifications" จะถูกอ่านเป็นรหัสวอร์ด
  @Get('notifications')
  async findAllNotification(
    @Query('device') device: string,
    @Query('page') page: string,
    @Query('perpage') perpage: string,
    @Request() req: { user: JwtPayloadDto },
  ) {
    return this.mobileService.findAllNotification(device, page, perpage, req.user);
  }

  @Get(':ward')
  async findOne(@Param('ward') ward: string, @Request() req: { user: JwtPayloadDto }) {
    return this.mobileService.findDeviceByWard(ward, req.user);
  }
}
