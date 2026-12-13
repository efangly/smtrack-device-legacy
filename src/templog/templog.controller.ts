import {
  Controller,
  Get,
  Post,
  Body,
  Put,
  Param,
  Delete,
  HttpCode,
  HttpStatus,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { TemplogService } from './templog.service';
import { CreateTemplogDto } from './dto/create-templog.dto';
import { UpdateTemplogDto } from './dto/update-templog.dto';
import { DeviceJwtAuthGuard, JwtAuthGuard, RolesGuard } from '../common/guards';
import { Roles } from '../common/decorators';
import { Role } from '../common/enums/role.enum';
import { DevicePayloadDto, JwtPayloadDto } from '../common/dto';

@ApiTags('templog')
@ApiBearerAuth('jwt')
@Controller('templog')
export class TemplogController {
  constructor(private readonly templogService: TemplogService) {}

  @Post()
  @ApiBearerAuth('device')
  @UseGuards(DeviceJwtAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  async create(
    @Body() createTemplogDto: CreateTemplogDto,
    @Request() req: { user: DevicePayloadDto },
  ) {
    createTemplogDto.isAlert = false;
    return this.templogService.create(createTemplogDto, req.user);
  }

  @Post('alert/notification')
  @ApiBearerAuth('device')
  @UseGuards(DeviceJwtAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  async createWithAlert(
    @Body() createTemplogDto: CreateTemplogDto,
    @Request() req: { user: DevicePayloadDto },
  ) {
    createTemplogDto.isAlert = true;
    return this.templogService.create(createTemplogDto, req.user);
  }

  @Get('alert/notification')
  @UseGuards(JwtAuthGuard)
  async findAll(
    @Query('page') page: string,
    @Query('perpage') perpage: string,
    @Request() req: { user: JwtPayloadDto },
  ) {
    return this.templogService.findAll(page, perpage, req.user);
  }

  @Get('dashboard/count')
  @UseGuards(JwtAuthGuard)
  async findDashboard(@Query('ward') ward: string, @Request() req: { user: JwtPayloadDto }) {
    return this.templogService.findDashboard(req.user, ward);
  }

  @Get('history/notification')
  @UseGuards(JwtAuthGuard)
  async findNotification(@Request() req: { user: JwtPayloadDto }, @Query('filter') filter: string) {
    return this.templogService.findHistory(req.user, filter);
  }

  @Get(':id')
  @UseGuards(JwtAuthGuard)
  async findOne(@Param('id') id: string, @Request() req: { user: JwtPayloadDto }) {
    return this.templogService.findOne(id, req.user);
  }

  // @Roles ต้องมาคู่กับ RolesGuard เสมอ ไม่งั้นเป็นแค่ metadata ที่ไม่มีใครอ่าน
  // (ของเดิมใส่ไว้แต่ JwtAuthGuard ผลคือ user ที่ login แล้วคนไหนก็แก้/ลบ log ได้)
  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SUPER, Role.SERVICE)
  async update(@Param('id') id: string, @Body() updateTemplogDto: UpdateTemplogDto) {
    return this.templogService.update(id, updateTemplogDto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SUPER, Role.SERVICE)
  async remove(@Param('id') id: string) {
    return this.templogService.remove(id);
  }
}
