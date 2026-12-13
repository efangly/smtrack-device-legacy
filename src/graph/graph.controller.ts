import { Controller, Get, Param, Query, UseGuards, Request } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GraphService } from './graph.service';
import { JwtAuthGuard } from '../common/guards';
import { JwtPayloadDto } from '../common/dto';
import { QueryDailyDto, QueryGraphDto } from './dto/query-graph.dto';

@ApiTags('graph')
@ApiBearerAuth('jwt')
@Controller('graph')
@UseGuards(JwtAuthGuard)
export class GraphController {
  constructor(private readonly graphService: GraphService) {}

  @Get()
  @ApiOperation({ summary: 'กราฟอุณหภูมิของอุปกรณ์หนึ่งตัวตามช่วงเวลา' })
  async findAll(@Query() query: QueryGraphDto, @Request() req: { user: JwtPayloadDto }) {
    return this.graphService.findAll(query.sn, query.filter, req.user);
  }

  @Get(':date')
  @ApiOperation({ summary: 'สรุปความถี่การส่ง log และจำนวน alert รายวันของทุกอุปกรณ์' })
  async getMetrics(@Param() params: QueryDailyDto, @Request() req: { user: JwtPayloadDto }) {
    return this.graphService.dailyResult(params.date, req.user);
  }
}
