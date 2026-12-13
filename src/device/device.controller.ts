import {
  Controller,
  Query,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  HttpStatus,
  HttpCode,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DeviceService } from './device.service';
import { CreateDeviceDto } from './dto/create-device.dto';
import { UpdateDeviceDto } from './dto/update-device.dto';
import { JwtAuthGuard, RolesGuard } from '../common/guards';
import { Roles } from '../common/decorators';
import { Role } from '../common/enums/role.enum';
import { JwtPayloadDto } from '../common/dto';

@ApiTags('device')
@ApiBearerAuth('jwt')
@Controller('device')
export class DeviceController {
  constructor(private readonly deviceService: DeviceService) {}

  // ⚠️ ของเดิม route นี้มี @Roles อยู่แต่ **ไม่มี @UseGuards** — decorator @Roles เป็นแค่ metadata
  // ถ้าไม่มี RolesGuard มาอ่านก็ไม่มีผลอะไรเลย ผลคือใครก็ได้ยิง POST /legacy/device สร้าง
  // device ใหม่และได้ device token กลับไปโดยไม่ต้อง auth เพิ่ม guard ให้ตรงกับ route อื่น
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Post()
  @Roles(Role.SUPER, Role.SERVICE)
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() createDeviceDto: CreateDeviceDto) {
    return this.deviceService.create(createDeviceDto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get()
  async findAll(
    @Query('filter') filter: string,
    @Query('ward') ward: string,
    @Query('page') page: string,
    @Query('perpage') perpage: string,
    @Request() req: { user: JwtPayloadDto },
  ) {
    return this.deviceService.findAll(filter, ward, page, perpage, req.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get(':id')
  async findOne(@Param('id') id: string, @Request() req: { user: JwtPayloadDto }) {
    return this.deviceService.findOne(id, req.user);
  }

  /** token สำหรับติดตั้งเครื่อง — endpoint อื่นไม่คืนค่านี้ */
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get(':id/token')
  @Roles(Role.SUPER, Role.SERVICE)
  async getToken(@Param('id') id: string, @Request() req: { user: JwtPayloadDto }) {
    return this.deviceService.getToken(id, req.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Get('/devices/list')
  async findDeviceList(@Request() req: { user: JwtPayloadDto }) {
    return this.deviceService.getDeviceList(req.user);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Put(':id')
  @Roles(Role.SUPER, Role.SERVICE)
  async update(@Param('id') id: string, @Body() updateDeviceDto: UpdateDeviceDto) {
    return this.deviceService.update(id, updateDeviceDto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Delete(':id')
  @Roles(Role.SUPER, Role.SERVICE)
  async remove(@Param('id') id: string) {
    return this.deviceService.remove(id);
  }
}
