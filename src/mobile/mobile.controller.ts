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

  @Get(':ward')
  async findOne(@Param('ward') ward: string, @Request() req: { user: JwtPayloadDto }) {
    return this.mobileService.findDeviceByWard(ward, req.user);
  }
}
