import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GraphService } from './graph.service';
import { JwtAuthGuard } from '../common/guards';
import { QueryDailyDto, QueryGraphDto } from './dto/query-graph.dto';

@ApiTags('graph')
@ApiBearerAuth('jwt')
@Controller('graph')
@UseGuards(JwtAuthGuard)
export class GraphController {
  constructor(private readonly graphService: GraphService) {}

  @Get()
  @ApiOperation({ summary: 'กราฟอุณหภูมิของอุปกรณ์หนึ่งตัวตามช่วงเวลา' })
  async findAll(@Query() query: QueryGraphDto) {
    return this.graphService.findAll(query.sn, query.filter);
  }

  @Get(':date')
  @ApiOperation({ summary: 'สรุปความถี่การส่ง log และจำนวน alert รายวันของทุกอุปกรณ์' })
  async getMetrics(@Param() params: QueryDailyDto) {
    return this.graphService.dailyResult(params.date);
  }
}
